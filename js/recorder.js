(function (global) {
  'use strict';

  /**
   * Lightweight note-event recorder & player (no microphone needed).
   * Stores exact MIDI noteOn / noteOff timestamps for crisp playback & key illumination.
   */
  class NoteRecorder {
    constructor(audioEngine, pianoKeyboard, callbacks) {
      this.audio = audioEngine;
      this.keyboard = pianoKeyboard;
      this.cb = Object.assign({
        onRecordStateChange: function () {},
        onRecordTick: function () {},
        onPlaybackStateChange: function () {},
      }, callbacks || {});

      this.isRecording = false;
      this.isPlayingBack = false;
      this.playingId = null;

      this._startTime = 0;
      this._events = [];
      this._tickTimer = null;
      this._playTimers = [];
    }

    startRecording() {
      if (this.isRecording) return;
      this.stopPlayback();
      this.isRecording = true;
      this._startTime = performance.now();
      this._events = [];
      this.cb.onRecordStateChange(true);
      this.cb.onRecordTick(0);

      this._tickTimer = window.setInterval(() => {
        const sec = Math.floor((performance.now() - this._startTime) / 1000);
        this.cb.onRecordTick(sec);
        // Auto-stop after 3 minutes so recordings stay lightweight
        if (sec >= 180) {
          this.stopRecording();
        }
      }, 250);
    }

    recordNoteOn(midi) {
      if (!this.isRecording) return;
      if (this._events.length >= 2000) return;
      this._events.push({
        type: 'on',
        n: midi,
        t: Math.round(performance.now() - this._startTime),
      });
    }

    recordNoteOff(midi) {
      if (!this.isRecording) return;
      if (this._events.length >= 2000) return;
      this._events.push({
        type: 'off',
        n: midi,
        t: Math.round(performance.now() - this._startTime),
      });
    }

    stopRecording(timbre) {
      if (!this.isRecording) return null;
      this.isRecording = false;
      if (this._tickTimer) {
        window.clearInterval(this._tickTimer);
        this._tickTimer = null;
      }
      this.cb.onRecordStateChange(false);

      const noteOns = this._events.filter((e) => e.type === 'on');
      if (noteOns.length === 0) {
        this._events = [];
        return null;
      }

      // Trim leading silence so playback starts right away
      const firstT = noteOns[0].t;
      const normalized = this._events
        .filter((e) => e.t >= firstT)
        .map((e) => ({
          type: e.type,
          n: e.n,
          t: Math.max(0, e.t - firstT),
        }));

      const lastT = normalized[normalized.length - 1].t;
      const durationSec = Math.max(1, Math.round((lastT + 350) / 1000));

      const now = new Date();
      const pad = (v) => String(v).padStart(2, '0');
      const timeLabel =
        (now.getMonth() + 1) + '月' + now.getDate() + '日 ' +
        pad(now.getHours()) + ':' + pad(now.getMinutes());

      this._events = [];
      return {
        id: 'rec_' + Date.now(),
        title: '练琴录音 ' + timeLabel,
        createdAt: now.getTime(),
        durationSec: durationSec,
        noteCount: noteOns.length,
        timbre: timbre || this.audio.timbre || 'piano',
        events: normalized,
      };
    }

    playRecording(rec) {
      if (!rec || !rec.events || rec.events.length === 0) return;
      this.stopPlayback();
      if (this.isRecording) {
        this.stopRecording();
      }

      this.isPlayingBack = true;
      this.playingId = rec.id;
      this.cb.onPlaybackStateChange(true, rec.id);

      const prevTimbre = this.audio.timbre;
      if (rec.timbre) {
        this.audio.setTimbre(rec.timbre);
      }

      let maxT = 0;
      const events = rec.events;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.t > maxT) maxT = ev.t;
        const timerId = window.setTimeout(() => {
          if (!this.isPlayingBack) return;
          if (ev.type === 'on') {
            this.audio.noteOn(ev.n, 0.82);
            this.keyboard.setDemoActive(ev.n, true);
          } else {
            this.audio.noteOff(ev.n);
            this.keyboard.setDemoActive(ev.n, false);
          }
        }, ev.t);
        this._playTimers.push(timerId);
      }

      const endTimer = window.setTimeout(() => {
        this.audio.setTimbre(prevTimbre);
        this.stopPlayback();
      }, maxT + 650);
      this._playTimers.push(endTimer);
    }

    stopPlayback() {
      if (this._playTimers.length > 0) {
        this._playTimers.forEach((id) => window.clearTimeout(id));
        this._playTimers = [];
      }
      const wasPlaying = this.isPlayingBack;
      this.isPlayingBack = false;
      this.playingId = null;
      if (wasPlaying) {
        this.audio.stopAll();
        this.keyboard.clearDemoActive();
        this.cb.onPlaybackStateChange(false, null);
      }
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.NoteRecorder = NoteRecorder;
})(window);
