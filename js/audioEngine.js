(function (global) {
  'use strict';

  const MT = global.PianoApp.MusicTheory;

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.dryGain = null;
      this.wetGain = null;
      this.convolver = null;
      this.noiseBuffer = null;
      this.timbre = 'piano';
      this.volume = 0.85;
      this.sustain = false;
      this.sustainedNotes = new Set(); // midi notes held by sustain pedal
      this.activeVoices = new Map(); // midi -> voice object
      this._unlocked = false;

      this._bindUnlock();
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
      };

      ['pointerdown', 'touchstart', 'keydown'].forEach((evt) => {
        window.addEventListener(evt, unlock, { passive: true });
      });
    }

    ensureContext() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        return this.ctx;
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;

      this.ctx = new AudioCtx();

      // Master gain -> Compressor -> Destination
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.86;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.18;

      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this._createRoomImpulse(1.05, 2.8);

      this.masterGain.connect(this.dryGain);
      this.masterGain.connect(this.convolver);
      this.convolver.connect(this.wetGain);

      this.dryGain.connect(compressor);
      this.wetGain.connect(compressor);
      compressor.connect(this.ctx.destination);

      this.noiseBuffer = this._createNoiseBuffer(0.03);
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
          // Gentle low-pass smoothing for warm wooden room ambiance
          lp = lp * 0.72 + white * 0.28;
          const env = Math.pow(1 - i / length, decay);
          data[i] = lp * env;
        }
      }
      return impulse;
    }

    _createNoiseBuffer(duration) {
      const rate = this.ctx.sampleRate;
      const length = Math.floor(rate * duration);
      const buffer = this.ctx.createBuffer(1, length, rate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const env = 1 - i / length;
        data[i] = (Math.random() * 2 - 1) * env * env;
      }
      return buffer;
    }

    setTimbre(timbre) {
      if (timbre === 'piano' || timbre === 'musicbox' || timbre === 'marimba') {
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
        const releaseTime = this.timbre === 'musicbox' ? 0.4 : this.timbre === 'marimba' ? 0.14 : 0.24;
        this.sustainedNotes.forEach((midi) => {
          if (this.activeVoices.has(midi)) {
            this._stopVoice(this.activeVoices.get(midi), now, releaseTime);
            this.activeVoices.delete(midi);
          }
        });
        this.sustainedNotes.clear();
      }
    }

    noteOn(midi, velocity) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const vel = Math.max(0.2, Math.min(1, velocity == null ? 0.82 : velocity));
      const now = ctx.currentTime;
      this.sustainedNotes.delete(midi);

      // Cleanly fade out existing voice on the same note to avoid clicks
      if (this.activeVoices.has(midi)) {
        this._stopVoice(this.activeVoices.get(midi), now, 0.025);
        this.activeVoices.delete(midi);
      }

      let voice;
      if (this.timbre === 'musicbox') {
        voice = this._triggerMusicBox(midi, vel, now);
      } else if (this.timbre === 'marimba') {
        voice = this._triggerMarimba(midi, vel, now);
      } else {
        voice = this._triggerPiano(midi, vel, now);
      }

      this.activeVoices.set(midi, voice);
    }

    noteOff(midi) {
      if (!this.ctx || !this.activeVoices.has(midi)) return;
      if (this.sustain) {
        this.sustainedNotes.add(midi);
        return;
      }
      const voice = this.activeVoices.get(midi);
      const releaseTime = this.timbre === 'musicbox' ? 0.45 : this.timbre === 'marimba' ? 0.14 : 0.24;
      this._stopVoice(voice, this.ctx.currentTime, releaseTime);
      this.activeVoices.delete(midi);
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
      osc.start(now);
      osc.stop(now + 0.055);
    }

    playShortNote(midi, durationSec, velocity) {
      this.noteOn(midi, velocity);
      const durMs = Math.max(120, (durationSec || 0.45) * 1000);
      window.setTimeout(() => {
        this.noteOff(midi);
      }, durMs);
    }

    stopAll() {
      this.sustainedNotes.clear();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      this.activeVoices.forEach((voice) => {
        this._stopVoice(voice, now, 0.04);
      });
      this.activeVoices.clear();
    }

    _stopVoice(voice, now, releaseSec) {
      if (!voice || voice.stopped) return;
      voice.stopped = true;
      try {
        const g = voice.envGain.gain;
        g.cancelScheduledValues(now);
        const current = Math.max(0.0001, g.value);
        g.setValueAtTime(current, now);
        g.exponentialRampToValueAtTime(0.0001, now + releaseSec);

        const stopAt = now + releaseSec + 0.03;
        voice.nodes.forEach((n) => {
          try { n.stop(stopAt); } catch (_) {}
        });
      } catch (_) {
        // ignore
      }
    }

    _triggerPiano(midi, vel, now) {
      const ctx = this.ctx;
      const freq = MT.midiToFreq(midi);

      // Pitch-dependent decay: lower notes ring longer, upper notes crisper
      const pitchNorm = Math.max(0, Math.min(1, (midi - 36) / 60));
      const sustainDecay = (this.sustain ? 3.3 : 2.6) - pitchNorm * 1.45;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(0.36 * vel, now + 0.007);
      envGain.gain.exponentialRampToValueAtTime(0.16 * vel, now + 0.18);
      envGain.gain.exponentialRampToValueAtTime(0.0008, now + sustainDecay);

      // Dynamic warmth low-pass filter mimicking string overtone damping
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.7;
      const peakCutoff = Math.min(7200, freq * (6.2 - pitchNorm * 2.2));
      const tailCutoff = Math.min(2400, freq * 2.0);
      filter.frequency.setValueAtTime(peakCutoff, now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(260, tailCutoff), now + 0.65);

      filter.connect(envGain);
      envGain.connect(this.masterGain);

      const nodes = [];

      // Harmonics: warm fundamental + slightly detuned unison + 2nd/3rd/4th partials
      const partials = [
        { mult: 1.0, type: 'triangle', gain: 0.65, detune: -1.2 },
        { mult: 1.0, type: 'sine', gain: 0.48, detune: 1.2 },
        { mult: 2.0, type: 'sine', gain: 0.34, detune: 0.6 },
        { mult: 3.0, type: 'sine', gain: 0.14, detune: -0.8 },
        { mult: 4.0, type: 'sine', gain: 0.055, detune: 0 },
      ];

      partials.forEach((p) => {
        if (freq * p.mult > 11000) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = p.type;
        osc.frequency.setValueAtTime(freq * p.mult, now);
        osc.detune.setValueAtTime(p.detune, now);
        g.gain.setValueAtTime(p.gain, now);
        if (p.mult >= 3) {
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
        }
        osc.connect(g);
        g.connect(filter);
        osc.start(now);
        osc.stop(now + sustainDecay + 0.15);
        nodes.push(osc);
      });

      // Soft felt hammer transient
      if (this.noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(Math.min(3200, Math.max(700, freq * 2.4)), now);
        bp.Q.value = 1.4;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.11 * vel, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
        noise.connect(bp);
        bp.connect(ng);
        ng.connect(envGain);
        noise.start(now);
        nodes.push(noise);
      }

      return { envGain, nodes, stopped: false };
    }

    _triggerMusicBox(midi, vel, now) {
      const ctx = this.ctx;
      const freq = MT.midiToFreq(midi);
      const decay = 2.0;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(0.28 * vel, now + 0.003);
      envGain.gain.exponentialRampToValueAtTime(0.0005, now + decay);
      envGain.connect(this.masterGain);

      const nodes = [];
      const partials = [
        { mult: 1.0, gain: 0.78, dur: decay },
        { mult: 2.0, gain: 0.22, dur: 0.8 },
        { mult: 3.98, gain: 0.14, dur: 0.25 },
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
      });

      return { envGain, nodes, stopped: false };
    }

    _triggerMarimba(midi, vel, now) {
      const ctx = this.ctx;
      const freq = MT.midiToFreq(midi);
      const decay = 0.58;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(0.42 * vel, now + 0.004);
      envGain.gain.exponentialRampToValueAtTime(0.0008, now + decay);
      envGain.connect(this.masterGain);

      const nodes = [];
      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(freq, now);
      osc1.connect(envGain);
      osc1.start(now);
      osc1.stop(now + decay + 0.05);
      nodes.push(osc1);

      // Characteristic wooden bar 4th harmonic click
      if (freq * 4 < 11000) {
        const osc2 = ctx.createOscillator();
        const g2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 4, now);
        g2.gain.setValueAtTime(0.24, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
        osc2.connect(g2);
        g2.connect(envGain);
        osc2.start(now);
        osc2.stop(now + 0.08);
        nodes.push(osc2);
      }

      return { envGain, nodes, stopped: false };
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
        osc.start(t);
        osc.stop(t + 0.45);
      });
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.AudioEngine = AudioEngine;
})(window);
