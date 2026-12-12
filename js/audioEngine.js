(function (global) {
  'use strict';

  const MT = global.PianoApp.MusicTheory;

  // Local Salamander Grand Piano (Yamaha C5, CC BY 3.0) minor-third sample map.
  // Ordered with middle octaves (C4..C6) first so default 15-key view is ready first.
  const PIANO_SAMPLE_LIST = [
    { midi: 60, file: 'audio/piano/C4.mp3' },
    { midi: 63, file: 'audio/piano/Ds4.mp3' },
    { midi: 66, file: 'audio/piano/Fs4.mp3' },
    { midi: 69, file: 'audio/piano/A4.mp3' },
    { midi: 72, file: 'audio/piano/C5.mp3' },
    { midi: 75, file: 'audio/piano/Ds5.mp3' },
    { midi: 78, file: 'audio/piano/Fs5.mp3' },
    { midi: 81, file: 'audio/piano/A5.mp3' },
    { midi: 84, file: 'audio/piano/C6.mp3' },
    { midi: 48, file: 'audio/piano/C3.mp3' },
    { midi: 51, file: 'audio/piano/Ds3.mp3' },
    { midi: 54, file: 'audio/piano/Fs3.mp3' },
    { midi: 57, file: 'audio/piano/A3.mp3' },
    { midi: 87, file: 'audio/piano/Ds6.mp3' },
    { midi: 90, file: 'audio/piano/Fs6.mp3' },
    { midi: 93, file: 'audio/piano/A6.mp3' },
    { midi: 96, file: 'audio/piano/C7.mp3' },
    { midi: 36, file: 'audio/piano/C2.mp3' },
    { midi: 39, file: 'audio/piano/Ds2.mp3' },
    { midi: 42, file: 'audio/piano/Fs2.mp3' },
    { midi: 45, file: 'audio/piano/A2.mp3' },
  ];

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.dryGain = null;
      this.wetGain = null;
      this.convolver = null;
      this.pianoWave = null;

      this.timbre = 'piano';
      this.volume = 0.85;
      this.sustain = false;
      this.sustainedNotes = new Set();
      this.activeVoices = new Map(); // midi -> voice
      this.maxPolyphony = 24;
      this._unlocked = false;

      // Sample storage
      this.rawSampleData = new Map(); // sampleMidi -> ArrayBuffer
      this.sampleBuffers = new Map(); // sampleMidi -> AudioBuffer
      this.decodingMidis = new Set();
      this._prefetchStarted = false;

      this._bindUnlock();
      this._prefetchSamples();
    }

    _bindUnlock() {
      const unlock = () => {
        this.ensureContext();
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        if (this.ctx && !this._unlocked) {
          try {
            const buf = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
            const src = this.ctx.createBufferSource();
            src.buffer = buf;
            src.connect(this.ctx.destination);
            src.start(0);
            this._unlocked = true;
          } catch (_) {
            // ignore
          }
        }
        this._decodePendingSamples();
      };

      ['pointerdown', 'touchstart', 'keydown'].forEach((evt) => {
        window.addEventListener(evt, unlock, { passive: true });
      });
    }

    _prefetchSamples() {
      if (this._prefetchStarted) return;
      if (window.location && window.location.protocol === 'file:') {
        // Local file:// protocol blocks fetch() via browser CORS; fallback synth handles file:// cleanly
        return;
      }
      this._prefetchStarted = true;

      PIANO_SAMPLE_LIST.forEach((item) => {
        fetch(item.file)
          .then((resp) => (resp.ok ? resp.arrayBuffer() : null))
          .then((buf) => {
            if (!buf) return;
            this.rawSampleData.set(item.midi, buf);
            if (this.ctx) {
              this._decodeOneSample(item.midi, buf);
            }
          })
          .catch(() => {
            // Silently fall back to warm harmonic synth if offline & uncached
          });
      });
    }

    _decodePendingSamples() {
      if (!this.ctx) return;
      this.rawSampleData.forEach((buf, midi) => {
        if (!this.sampleBuffers.has(midi) && !this.decodingMidis.has(midi)) {
          this._decodeOneSample(midi, buf);
        }
      });
    }

    _decodeOneSample(midi, arrayBuffer) {
      if (!this.ctx || this.sampleBuffers.has(midi) || this.decodingMidis.has(midi)) return;
      this.decodingMidis.add(midi);

      try {
        // Slice buffer so raw copy stays intact if Safari retries decode
        const copy = arrayBuffer.slice(0);
        const onDecoded = (audioBuf) => {
          this.decodingMidis.delete(midi);
          if (audioBuf) {
            this.sampleBuffers.set(midi, audioBuf);
          }
        };
        const onError = () => {
          this.decodingMidis.delete(midi);
        };

        const res = this.ctx.decodeAudioData(copy, onDecoded, onError);
        if (res && typeof res.then === 'function') {
          res.then(onDecoded).catch(onError);
        }
      } catch (_) {
        this.decodingMidis.delete(midi);
      }
    }

    _findNearestSample(midi) {
      if (this.sampleBuffers.size === 0) return null;
      let bestMidi = null;
      let bestDist = Infinity;
      this.sampleBuffers.forEach((buf, sMidi) => {
        const dist = Math.abs(midi - sMidi);
        if (dist < bestDist) {
          bestDist = dist;
          bestMidi = sMidi;
        }
      });
      if (bestMidi === null || bestDist > 12) return null;
      return {
        sampleMidi: bestMidi,
        buffer: this.sampleBuffers.get(bestMidi),
      };
    }

    ensureContext() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        this._decodePendingSamples();
        return this.ctx;
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;

      this.ctx = new AudioCtx();

      // Master gain -> subtle room air + transparent limiter -> Destination
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 16;
      compressor.ratio.value = 3;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.18;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.92;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.12;

      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this._createRoomImpulse(1.15, 3.1);

      this.masterGain.connect(this.dryGain);
      this.masterGain.connect(this.convolver);
      this.convolver.connect(this.wetGain);

      this.dryGain.connect(compressor);
      this.wetGain.connect(compressor);
      compressor.connect(this.ctx.destination);

      // Rich harmonic periodic wave for fallback acoustic piano (when opened via file://)
      const real = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]);
      const imag = new Float32Array([0, 1.0, 0.42, 0.18, 0.09, 0.045, 0.025, 0.012, 0.006]);
      try {
        this.pianoWave = this.ctx.createPeriodicWave(real, imag);
      } catch (_) {
        this.pianoWave = null;
      }

      this._decodePendingSamples();
      return this.ctx;
    }

    _createRoomImpulse(duration, decay) {
      const rate = this.ctx.sampleRate;
      const length = Math.floor(rate * duration);
      const impulse = this.ctx.createBuffer(2, length, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          lp = lp * 0.76 + white * 0.24;
          const env = Math.pow(1 - i / length, decay);
          data[i] = lp * env;
        }
      }
      return impulse;
    }

    setTimbre(timbre) {
      if (timbre === 'piano' || timbre === 'epiano' || timbre === 'musicbox' || timbre === 'marimba') {
        this.timbre = timbre;
      }
    }

    setVolume(vol) {
      this.volume = Math.max(0.05, Math.min(1, vol));
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
      }
    }

    setSustain(enabled) {
      this.sustain = !!enabled;
      if (!this.sustain && this.sustainedNotes.size > 0) {
        const now = this.ctx ? this.ctx.currentTime : 0;
        const releaseTime = this._getReleaseDuration();
        this.sustainedNotes.forEach((midi) => {
          if (this.activeVoices.has(midi)) {
            this._stopVoice(this.activeVoices.get(midi), now, releaseTime);
            this.activeVoices.delete(midi);
          }
        });
        this.sustainedNotes.clear();
      }
    }

    _getReleaseDuration() {
      if (this.timbre === 'musicbox') return 0.55;
      if (this.timbre === 'marimba') return 0.18;
      if (this.timbre === 'epiano') return 0.36;
      return 0.34;
    }

    noteOn(midi, velocity) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const vel = Math.max(0.2, Math.min(1, velocity == null ? 0.82 : velocity));
      const now = ctx.currentTime;
      this.sustainedNotes.delete(midi);

      // Smoothly release previous voice on re-strike without clicking
      if (this.activeVoices.has(midi)) {
        this._stopVoice(this.activeVoices.get(midi), now, 0.045);
        this.activeVoices.delete(midi);
      }

      // Enforce polyphony cap so rapid glissandos with sustain on never overload iPad Safari
      if (this.activeVoices.size >= this.maxPolyphony) {
        const oldestMidi = this.activeVoices.keys().next().value;
        if (oldestMidi !== undefined) {
          const oldestVoice = this.activeVoices.get(oldestMidi);
          this.activeVoices.delete(oldestMidi);
          this.sustainedNotes.delete(oldestMidi);
          this._stopVoice(oldestVoice, now, 0.05);
        }
      }

      let voice;
      if (this.timbre === 'musicbox') {
        voice = this._triggerMusicBox(midi, vel, now);
      } else if (this.timbre === 'marimba') {
        voice = this._triggerMarimba(midi, vel, now);
      } else if (this.timbre === 'epiano') {
        voice = this._triggerElectricPiano(midi, vel, now);
      } else {
        const nearest = this._findNearestSample(midi);
        if (nearest) {
          voice = this._triggerSampledPiano(midi, vel, now, nearest);
        } else {
          voice = this._triggerFallbackPiano(midi, vel, now);
        }
      }

      voice.midi = midi;
      this._attachNaturalEndCleanup(voice);
      this.activeVoices.set(midi, voice);
    }

    _attachNaturalEndCleanup(voice) {
      if (!voice || !voice.nodes || voice.nodes.length === 0) return;
      const primaryNode = voice.nodes[0];
      primaryNode.onended = () => {
        this._disconnectVoiceGraph(voice);
        if (voice.midi !== undefined && this.activeVoices.get(voice.midi) === voice) {
          this.activeVoices.delete(voice.midi);
          this.sustainedNotes.delete(voice.midi);
        }
      };
    }

    _disconnectVoiceGraph(voice) {
      if (!voice || voice.disconnected) return;
      voice.disconnected = true;
      if (voice._cleanupTimer) {
        window.clearTimeout(voice._cleanupTimer);
        voice._cleanupTimer = null;
      }
      if (voice.cleanupNodes) {
        for (let i = 0; i < voice.cleanupNodes.length; i++) {
          try { voice.cleanupNodes[i].disconnect(); } catch (_) {}
        }
      }
      if (voice.releaseGain) {
        try { voice.releaseGain.disconnect(); } catch (_) {}
      }
    }

    noteOff(midi) {
      if (!this.ctx || !this.activeVoices.has(midi)) return;
      if (this.sustain) {
        this.sustainedNotes.add(midi);
        return;
      }
      const voice = this.activeVoices.get(midi);
      this._stopVoice(voice, this.ctx.currentTime, this._getReleaseDuration());
      this.activeVoices.delete(midi);
    }

    playShortNote(midi, durationSec, velocity) {
      this.noteOn(midi, velocity);
      const durMs = Math.max(140, (durationSec || 0.48) * 1000);
      window.setTimeout(() => {
        this.noteOff(midi);
      }, durMs);
    }

    stopAll() {
      this.sustainedNotes.clear();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      this.activeVoices.forEach((voice) => {
        this._stopVoice(voice, now, 0.06);
      });
      this.activeVoices.clear();
    }

    /**
     * Dedicated releaseGain node stays at 1.0 until noteOff, avoiding WebKit/iPad Safari's
     * cancelScheduledValues() ramp-jump bug that previously caused abrupt cutoff clicks.
     */
    _stopVoice(voice, now, releaseSec) {
      if (!voice || voice.stopped) return;
      voice.stopped = true;
      try {
        const rg = voice.releaseGain.gain;
        rg.cancelScheduledValues(now);
        rg.setValueAtTime(1.0, now);
        rg.exponentialRampToValueAtTime(0.0001, now + releaseSec);

        const stopAt = now + releaseSec + 0.04;
        voice.nodes.forEach((n) => {
          try { n.stop(stopAt); } catch (_) {}
        });
      } catch (_) {
        // ignore
      }
      // Guarantee AudioNode graph disconnection in WebKit/Safari after release finishes
      voice._cleanupTimer = window.setTimeout(() => {
        this._disconnectVoiceGraph(voice);
      }, Math.ceil((releaseSec + 0.12) * 1000));
    }

    _triggerSampledPiano(midi, vel, now, sample) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = sample.buffer;
      const rate = Math.pow(2, (midi - sample.sampleMidi) / 12);
      src.playbackRate.setValueAtTime(rate, now);

      // Gentle velocity tone shaping so soft touches sound mellow and firm touches sparkle
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.5;
      const cutoff = 3600 + vel * 11000;
      filter.frequency.setValueAtTime(Math.min(16000, cutoff), now);

      const velGain = ctx.createGain();
      const targetAmp = 0.88 * Math.pow(vel, 0.82);
      velGain.gain.setValueAtTime(0.001, now);
      velGain.gain.linearRampToValueAtTime(targetAmp, now + 0.002);

      const releaseGain = ctx.createGain();
      releaseGain.gain.setValueAtTime(1.0, now);

      src.connect(filter);
      filter.connect(velGain);
      velGain.connect(releaseGain);
      releaseGain.connect(this.masterGain);

      src.start(now);
      return { releaseGain, nodes: [src], cleanupNodes: [src, filter, velGain], stopped: false };
    }

    _triggerFallbackPiano(midi, vel, now) {
      const ctx = this.ctx;
      const freq = MT.midiToFreq(midi);
      const pitchNorm = Math.max(0, Math.min(1, (midi - 36) / 60));
      const sustainDecay = (this.sustain ? 3.4 : 2.7) - pitchNorm * 1.3;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(0.32 * vel, now + 0.006);
      envGain.gain.exponentialRampToValueAtTime(0.15 * vel, now + 0.22);
      envGain.gain.exponentialRampToValueAtTime(0.0008, now + sustainDecay);

      const releaseGain = ctx.createGain();
      releaseGain.gain.setValueAtTime(1.0, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.6;
      filter.frequency.setValueAtTime(Math.min(6400, freq * 5.5), now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.8), now + 0.75);

      filter.connect(envGain);
      envGain.connect(releaseGain);
      releaseGain.connect(this.masterGain);

      const nodes = [];
      const cleanupNodes = [filter, envGain];
      [-1.5, 1.5].forEach((detune, idx) => {
        const osc = ctx.createOscillator();
        if (this.pianoWave) {
          osc.setPeriodicWave(this.pianoWave);
        } else {
          osc.type = idx === 0 ? 'sine' : 'triangle';
        }
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.setValueAtTime(detune, now);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, now);
        osc.connect(g);
        g.connect(filter);
        osc.start(now);
        osc.stop(now + sustainDecay + 0.15);
        nodes.push(osc);
        cleanupNodes.push(osc, g);
      });

      return { releaseGain, nodes, cleanupNodes, stopped: false };
    }

    _triggerElectricPiano(midi, vel, now) {
      const ctx = this.ctx;
      const freq = MT.midiToFreq(midi);
      const decay = this.sustain ? 2.8 : 2.1;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(0.34 * vel, now + 0.005);
      envGain.gain.exponentialRampToValueAtTime(0.16 * vel, now + 0.25);
      envGain.gain.exponentialRampToValueAtTime(0.0008, now + decay);

      const releaseGain = ctx.createGain();
      releaseGain.gain.setValueAtTime(1.0, now);

      envGain.connect(releaseGain);
      releaseGain.connect(this.masterGain);

      const nodes = [];
      const cleanupNodes = [envGain];
      // Warm Rhodes-style fundamental + bell tine overtone
      const partials = [
        { mult: 1.0, gain: 0.78, dur: decay },
        { mult: 2.0, gain: 0.2, dur: 0.9 },
        { mult: 3.0, gain: 0.08, dur: 0.35 },
        { mult: 7.0, gain: 0.05 * vel, dur: 0.12 },
      ];

      partials.forEach((p) => {
        if (freq * p.mult > 12000) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * p.mult, now);
        g.gain.setValueAtTime(p.gain, now);
        g.gain.exponentialRampToValueAtTime(0.0008, now + p.dur);
        osc.connect(g);
        g.connect(envGain);
        osc.start(now);
        osc.stop(now + decay + 0.1);
        nodes.push(osc);
        cleanupNodes.push(osc, g);
      });

      return { releaseGain, nodes, cleanupNodes, stopped: false };
    }

    _triggerMusicBox(midi, vel, now) {
      const ctx = this.ctx;
      const freq = MT.midiToFreq(midi);
      const decay = 2.1;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(0.28 * vel, now + 0.003);
      envGain.gain.exponentialRampToValueAtTime(0.0005, now + decay);

      const releaseGain = ctx.createGain();
      releaseGain.gain.setValueAtTime(1.0, now);

      envGain.connect(releaseGain);
      releaseGain.connect(this.masterGain);

      const nodes = [];
      const cleanupNodes = [envGain];
      const partials = [
        { mult: 1.0, gain: 0.78, dur: decay },
        { mult: 2.0, gain: 0.22, dur: 0.85 },
        { mult: 3.98, gain: 0.13, dur: 0.25 },
      ];

      partials.forEach((p) => {
        if (freq * p.mult > 13000) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * p.mult, now);
        g.gain.setValueAtTime(p.gain, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + p.dur);
        osc.connect(g);
        g.connect(envGain);
        osc.start(now);
        osc.stop(now + decay + 0.1);
        nodes.push(osc);
        cleanupNodes.push(osc, g);
      });

      return { releaseGain, nodes, cleanupNodes, stopped: false };
    }

    _triggerMarimba(midi, vel, now) {
      const ctx = this.ctx;
      const freq = MT.midiToFreq(midi);
      const decay = 0.6;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(0.42 * vel, now + 0.004);
      envGain.gain.exponentialRampToValueAtTime(0.0008, now + decay);

      const releaseGain = ctx.createGain();
      releaseGain.gain.setValueAtTime(1.0, now);

      envGain.connect(releaseGain);
      releaseGain.connect(this.masterGain);

      const nodes = [];
      const cleanupNodes = [envGain];
      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(freq, now);
      osc1.connect(envGain);
      osc1.start(now);
      osc1.stop(now + decay + 0.05);
      nodes.push(osc1);
      cleanupNodes.push(osc1);

      if (freq * 4 < 11000) {
        const osc2 = ctx.createOscillator();
        const g2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 4, now);
        g2.gain.setValueAtTime(0.22, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
        osc2.connect(g2);
        g2.connect(envGain);
        osc2.start(now);
        osc2.stop(now + 0.08);
        nodes.push(osc2);
        cleanupNodes.push(osc2, g2);
      }

      return { releaseGain, nodes, cleanupNodes, stopped: false };
    }

    playCountInTick(isFinal) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isFinal ? 1240 : 880, now);
      osc.frequency.exponentialRampToValueAtTime(isFinal ? 680 : 480, now + 0.035);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(isFinal ? 0.28 : 0.19, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);
      osc.connect(gain);
      gain.connect(this.masterGain || ctx.destination);
      osc.onended = () => {
        try { osc.disconnect(); gain.disconnect(); } catch (_) {}
      };
      osc.start(now);
      osc.stop(now + 0.055);
    }

    playUiChime(kind) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = kind === 'complete' ? [60, 64, 67, 72] : [67, 72];
      notes.forEach((m, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const t = now + idx * 0.085;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(MT.midiToFreq(m), t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.14, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.4);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.onended = () => {
          try { osc.disconnect(); g.disconnect(); } catch (_) {}
        };
        osc.start(t);
        osc.stop(t + 0.45);
      });
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.AudioEngine = AudioEngine;
})(window);
