(function (global) {
  'use strict';

  class Metronome {
    constructor(audioEngine, onBeat) {
      this.audio = audioEngine;
      this.onBeat = onBeat || function () {};
      this.bpm = 96;
      this.beatsPerBar = 4;
      this.isRunning = false;
      this.currentBeat = 0;
      this.nextNoteTime = 0;
      this.timerId = null;
    }

    setBpm(bpm) {
      this.bpm = Math.max(40, Math.min(180, Math.round(bpm)));
    }

    setBeatsPerBar(beats) {
      this.beatsPerBar = beats;
      if (this.currentBeat >= beats) {
        this.currentBeat = 0;
      }
    }

    start() {
      if (this.isRunning) return;
      const ctx = this.audio.ensureContext();
      if (!ctx) return;

      this.isRunning = true;
      this.currentBeat = 0;
      this.nextNoteTime = ctx.currentTime + 0.04;
      this.timerId = window.setInterval(() => this._scheduler(), 25);
    }

    stop() {
      if (!this.isRunning) return;
      this.isRunning = false;
      if (this.timerId) {
        window.clearInterval(this.timerId);
        this.timerId = null;
      }
    }

    toggle() {
      if (this.isRunning) {
        this.stop();
      } else {
        this.start();
      }
      return this.isRunning;
    }

    _scheduler() {
      const ctx = this.audio.ctx;
      if (!ctx || !this.isRunning) return;

      const scheduleAhead = 0.1;
      while (this.nextNoteTime < ctx.currentTime + scheduleAhead) {
        const beatIndex = this.currentBeat;
        const isAccent = beatIndex === 0;
        const scheduledTime = this.nextNoteTime;

        this._playClick(scheduledTime, isAccent);

        const delayMs = Math.max(0, (scheduledTime - ctx.currentTime) * 1000);
        window.setTimeout(() => {
          if (this.isRunning) {
            this.onBeat(beatIndex, isAccent);
          }
        }, delayMs);

        const secondsPerBeat = 60.0 / this.bpm;
        this.nextNoteTime += secondsPerBeat;
        this.currentBeat = (this.currentBeat + 1) % this.beatsPerBar;
      }
    }

    _playClick(time, isAccent) {
      const ctx = this.audio.ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isAccent ? 1180 : 820, time);
      osc.frequency.exponentialRampToValueAtTime(isAccent ? 620 : 440, time + 0.032);

      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(isAccent ? 0.32 : 0.2, time + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.042);

      osc.connect(gain);
      gain.connect(this.audio.masterGain || ctx.destination);
      osc.onended = () => {
        try { osc.disconnect(); gain.disconnect(); } catch (_) {}
      };
      osc.start(time);
      osc.stop(time + 0.05);
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.Metronome = Metronome;
})(window);
