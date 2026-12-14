(function (global) {
  'use strict';

  const MT = global.PianoApp.MusicTheory;

  class WaterfallPlayer {
    constructor(canvasEl, pianoKeyboard, audioEngine, callbacks) {
      this.canvas = canvasEl;
      this.ctx = canvasEl.getContext('2d');
      this.keyboard = pianoKeyboard;
      this.audio = audioEngine;
      this.cb = Object.assign({
        onStateChange: function () {},
        onProgress: function () {},
        onWaitingChange: function () {},
        onComplete: function () {},
        onLoopChange: function () {},
        onCountIn: function () {},
        onStaffUpdate: function () {},
      }, callbacks || {});

      this.song = null;
      this.notes = []; // enriched notes with state
      this.totalBeats = 0;

      this.practiceMode = 'wait'; // 'wait' | 'demo' | 'challenge'
      this.speed = 1.0;
      this.labelMode = 'solfege';

      this.isPlaying = false;
      this.isCountingIn = false;
      this.isWaiting = false;
      this.currentBeat = -1.8; // short lead-in so first note glides down nicely
      this.lastFrameTime = 0;
      this.rafId = null;

      // A-B Loop state (in beats)
      this.loopA = null;
      this.loopB = null;
      this._countInTimers = [];

      // Cached layout geometry to avoid 60fps forced synchronous reflow in Safari
      this._canvasRect = null;
      this._cachedLanes = null;
      this._cachedKeyRects = new Map();
      this._lastProgressPermille = -1;
      this._lastStaffKey = '';
      this._dirtyWhileWaiting = true;
      this.chordGroups = [];

      this.beatsVisible = 4.2;
      this.particles = [];
      this.wrongTaps = 0;
      this.demoPlayingIds = new Set();

      this._boundLoop = this._loop.bind(this);
      this.resize();
      window.addEventListener('resize', () => this.resize());
    }

    invalidateLayout() {
      this._canvasRect = null;
      this._cachedLanes = null;
      this._cachedKeyRects.clear();
      this._dirtyWhileWaiting = true;
    }

    _ensureLayoutCache() {
      if (!this._canvasRect || this._canvasRect.width === 0 || !this._cachedLanes) {
        this._canvasRect = this.canvas.getBoundingClientRect();
        this._cachedLanes = this.keyboard.getWhiteLaneRectsRelativeTo(this._canvasRect);
        this._cachedKeyRects.clear();
      }
    }

    _getCachedKeyRect(midi) {
      this._ensureLayoutCache();
      if (this._cachedKeyRects.has(midi)) {
        return this._cachedKeyRects.get(midi);
      }
      const kr = this.keyboard.getKeyRectRelativeTo(midi, this._canvasRect);
      this._cachedKeyRects.set(midi, kr);
      return kr;
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      this.keyboard.invalidateRectCache();
      this.invalidateLayout();
      // Use clientWidth/clientHeight so internal canvas coordinates remain accurate even under CSS 90deg rotation
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.width = w;
      this.height = h;
      this.render();
    }

    setLabelMode(mode) {
      this.labelMode = mode;
      if (!this.isPlaying) this.render();
    }

    setPracticeMode(mode) {
      this.practiceMode = mode;
      this.reset();
    }

    setSpeed(speed) {
      this.speed = speed;
    }

    loadSong(song) {
      this.stopDemoAudio();
      this.song = song;
      this.notes = (song.notes || []).map((item, idx) => ({
        id: idx,
        n: item.n,
        b: item.b,
        d: item.d,
        status: 'pending', // 'pending' | 'hit' | 'missed'
      }));
      let maxEnd = 0;
      for (let i = 0; i < this.notes.length; i++) {
        const end = this.notes[i].b + this.notes[i].d;
        if (end > maxEnd) maxEnd = end;
      }
      this.totalBeats = Math.max(1, maxEnd);
      this.chordGroups = this._buildChordGroups(this.notes);
      this.loopA = null;
      this.loopB = null;
      this._notifyLoopChange();
      this.reset();
    }

    reset() {
      this.pause();
      this.stopDemoAudio();
      this.currentBeat = this.loopA !== null ? Math.max(-1.6, this.loopA - 1.0) : -1.6;
      this.isWaiting = false;
      this.wrongTaps = 0;
      this.particles = [];
      for (let i = 0; i < this.notes.length; i++) {
        this.notes[i].status =
          this.loopA !== null && this.notes[i].b < this.loopA - 0.05 ? 'hit' : 'pending';
      }
      this.keyboard.setTargetNotes([]);
      this.cb.onWaitingChange(false);
      this._lastProgressPermille = -1;
      this._lastStaffKey = '';
      this._emitProgress(Math.max(0, Math.min(1, this.currentBeat / this.totalBeats)));
      this.cb.onStateChange(false);
      this._dirtyWhileWaiting = true;
      this._emitStaffSnapshot(true);
      this.render();
    }

    _buildChordGroups(notes) {
      const groups = [];
      for (let i = 0; i < notes.length; i++) {
        const note = notes[i];
        const prev = groups.length > 0 ? groups[groups.length - 1] : null;
        if (prev && Math.abs(note.b - prev.b) <= 0.08) {
          if (prev.midis.indexOf(note.n) === -1) {
            prev.midis.push(note.n);
          }
          prev.notes.push(note);
        } else {
          groups.push({
            b: note.b,
            midis: [note.n],
            notes: [note],
          });
        }
      }
      return groups;
    }

    _emitStaffSnapshot(force) {
      if (!this.chordGroups || this.chordGroups.length === 0) {
        if (force || this._lastStaffKey !== 'empty') {
          this._lastStaffKey = 'empty';
          this.cb.onStaffUpdate([], 0);
        }
        return;
      }

      const groups = this.chordGroups;
      let focusIdx = 0;
      let focusIsActive = false;

      if (this.practiceMode === 'demo') {
        let startedIdx = -1;
        for (let i = 0; i < groups.length; i++) {
          if (groups[i].b <= this.currentBeat + 0.04) {
            startedIdx = i;
          } else {
            break;
          }
        }
        if (startedIdx >= 0) {
          focusIdx = startedIdx;
          focusIsActive = true;
        } else {
          focusIdx = 0;
          focusIsActive = false;
        }
      } else {
        let found = -1;
        for (let i = 0; i < groups.length; i++) {
          const gNotes = groups[i].notes;
          for (let j = 0; j < gNotes.length; j++) {
            if (gNotes[j].status === 'pending') {
              found = i;
              break;
            }
          }
          if (found !== -1) break;
        }
        if (found !== -1) {
          focusIdx = found;
          focusIsActive = this.isWaiting || groups[found].b <= this.currentBeat + 0.75;
        } else {
          focusIdx = groups.length - 1;
          focusIsActive = false;
        }
      }

      const key = focusIdx + ':' + (focusIsActive ? '1' : '0');
      if (!force && key === this._lastStaffKey) return;
      this._lastStaffKey = key;

      const startIdx = Math.max(0, focusIdx - 1);
      const endIdx = Math.min(groups.length, startIdx + 9);
      const columns = [];
      let activeSlot = 0;

      for (let i = startIdx; i < endIdx; i++) {
        let state = 'upcoming';
        if (i < focusIdx) state = 'past';
        else if (i === focusIdx) {
          state = focusIsActive ? 'active' : 'upcoming';
          activeSlot = columns.length;
        }
        columns.push({
          midis: groups[i].midis,
          state: state,
        });
      }

      this.cb.onStaffUpdate(columns, activeSlot);
    }

    _emitProgress(ratio) {
      const permille = Math.round(ratio * 1000);
      if (permille !== this._lastProgressPermille) {
        this._lastProgressPermille = permille;
        this.cb.onProgress(ratio);
      }
    }

    seekToRatio(ratio) {
      if (!this.song || this.notes.length === 0) return;
      this._cancelCountIn();
      this.stopDemoAudio();
      const clamped = Math.max(0, Math.min(1, ratio));
      const targetBeat = clamped * this.totalBeats;
      this.currentBeat = clamped === 0 ? -1.4 : targetBeat - 0.15;
      this.isWaiting = false;
      for (let i = 0; i < this.notes.length; i++) {
        this.notes[i].status = this.notes[i].b < targetBeat - 0.05 ? 'hit' : 'pending';
      }
      this.keyboard.setTargetNotes([]);
      this.cb.onWaitingChange(false);
      this._emitProgress(clamped);
      this._dirtyWhileWaiting = true;
      this._emitStaffSnapshot(true);
      this.render();
    }

    toggleLoopPoint() {
      if (!this.song || this.notes.length === 0) return null;
      if (this.loopA === null) {
        this.loopA = Math.max(0, Math.min(this.totalBeats - 1, Math.max(0, this.currentBeat)));
        this.loopB = null;
      } else if (this.loopB === null) {
        const cur = Math.max(0, this.currentBeat);
        if (cur > this.loopA + 1.2) {
          this.loopB = Math.min(this.totalBeats, cur);
        } else {
          // If clicked near A (e.g. while paused), auto-select next ~8 beats (2 bars)
          this.loopB = Math.min(this.totalBeats, this.loopA + 8);
        }
        if (this.loopB <= this.loopA + 0.5) {
          this.loopA = null;
          this.loopB = null;
        }
      } else {
        this.loopA = null;
        this.loopB = null;
      }
      this._notifyLoopChange();
      return this.getLoopState();
    }

    clearLoop() {
      this.loopA = null;
      this.loopB = null;
      this._notifyLoopChange();
    }

    getLoopState() {
      return {
        loopA: this.loopA,
        loopB: this.loopB,
        ratioA: this.loopA !== null && this.totalBeats > 0 ? this.loopA / this.totalBeats : null,
        ratioB: this.loopB !== null && this.totalBeats > 0 ? this.loopB / this.totalBeats : null,
      };
    }

    _notifyLoopChange() {
      this.cb.onLoopChange(this.getLoopState());
    }

    _jumpToLoopStart() {
      this.stopDemoAudio();
      const startBeat = this.loopA !== null ? this.loopA : 0;
      this.currentBeat = startBeat - 0.85;
      this.isWaiting = false;
      for (let i = 0; i < this.notes.length; i++) {
        this.notes[i].status = this.notes[i].b < startBeat - 0.05 ? 'hit' : 'pending';
      }
      this.keyboard.setTargetNotes([]);
      this.cb.onWaitingChange(false);
    }

    _cancelCountIn() {
      if (this._countInTimers.length > 0) {
        this._countInTimers.forEach((id) => window.clearTimeout(id));
        this._countInTimers = [];
      }
      if (this.isCountingIn) {
        this.isCountingIn = false;
        this.cb.onCountIn(null);
      }
    }

    play(withCountIn) {
      if (!this.song || this.notes.length === 0) return;
      if (this.currentBeat >= this.totalBeats + 0.5) {
        this.reset();
      }

      const nearStart =
        this.loopA !== null ? this.currentBeat <= this.loopA : this.currentBeat <= 0.1;
      const shouldCountIn =
        withCountIn !== false && this.practiceMode === 'challenge' && nearStart;

      if (shouldCountIn) {
        this._startCountIn();
        return;
      }

      this._startPlaybackImmediate();
    }

    _startCountIn() {
      this._cancelCountIn();
      this.isCountingIn = true;
      this.cb.onStateChange(true);

      const effBpm = (this.song && this.song.bpm ? this.song.bpm : 96) * this.speed;
      const beatMs = Math.max(280, Math.min(800, Math.round(60000 / effBpm)));
      const steps = [3, 2, 1];

      steps.forEach((num, idx) => {
        const tid = window.setTimeout(() => {
          if (!this.isCountingIn) return;
          this.cb.onCountIn(num);
          this.audio.playCountInTick(num === 1);
        }, idx * beatMs);
        this._countInTimers.push(tid);
      });

      const goTid = window.setTimeout(() => {
        if (!this.isCountingIn) return;
        this.isCountingIn = false;
        this._countInTimers = [];
        this.cb.onCountIn(null);
        this._startPlaybackImmediate();
      }, steps.length * beatMs);
      this._countInTimers.push(goTid);
    }

    _startPlaybackImmediate() {
      this.isPlaying = true;
      this.lastFrameTime = performance.now();
      this.cb.onStateChange(true);
      if (!this.rafId) {
        this.rafId = window.requestAnimationFrame(this._boundLoop);
      }
    }

    pause() {
      this._cancelCountIn();
      this.isPlaying = false;
      this.stopDemoAudio();
      if (this.rafId) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.cb.onStateChange(false);
    }

    togglePlay() {
      if (this.isPlaying || this.isCountingIn) {
        this.pause();
      } else {
        this.play(true);
      }
    }

    stopDemoAudio() {
      if (this.demoPlayingIds.size > 0) {
        this.demoPlayingIds.clear();
        this.audio.stopAll();
      }
      this.keyboard.clearDemoActive();
    }

    /**
     * Called when user presses a key on the piano keyboard during practice mode.
     */
    handleUserNoteOn(midi) {
      if (!this.song || !this.isPlaying || this.practiceMode === 'demo') return;

      if (this.practiceMode === 'wait') {
        // Look for any pending note near the hit line (including slightly early hits for smoothness)
        let matched = null;
        for (let i = 0; i < this.notes.length; i++) {
          const note = this.notes[i];
          if (note.status !== 'pending') continue;
          if (note.b > this.currentBeat + 0.55) break;
          if (note.n === midi && note.b <= this.currentBeat + 0.55) {
            matched = note;
            break;
          }
        }

        if (matched) {
          matched.status = 'hit';
          this._dirtyWhileWaiting = true;
          this._spawnSparkle(midi);
          // Re-check waiting targets immediately
          this._updateWaitTargets();
          this._emitStaffSnapshot(false);
        } else if (this.isWaiting) {
          this.wrongTaps++;
          this.keyboard.flashWrong(midi);
        }
      } else if (this.practiceMode === 'challenge') {
        // Forgiving timing window ±0.55 beats for young learners
        let best = null;
        let bestDist = Infinity;
        for (let i = 0; i < this.notes.length; i++) {
          const note = this.notes[i];
          if (note.status !== 'pending') continue;
          const dist = Math.abs(note.b - this.currentBeat);
          if (note.n === midi && dist <= 0.55 && dist < bestDist) {
            best = note;
            bestDist = dist;
          }
        }
        if (best) {
          best.status = 'hit';
          this._spawnSparkle(midi);
        } else {
          this.wrongTaps++;
        }
      }
    }

    _updateWaitTargets() {
      const pendingAtLine = [];
      let earliestBeat = Infinity;
      const range = this.keyboard.getRangeInfo();
      const effBpm = (this.song && this.song.bpm ? this.song.bpm : 96) * this.speed;

      for (let i = 0; i < this.notes.length; i++) {
        const note = this.notes[i];
        if (note.status !== 'pending') continue;
        if (note.b <= this.currentBeat + 0.03) {
          // Auto-play off-screen deep bass / high notes as accompaniment so Wait mode never stalls
          if (note.n < range.startMidi || note.n > range.endMidi) {
            note.status = 'hit';
            const durSec = Math.min(2.2, Math.max(0.2, (note.d * 60) / effBpm));
            this.audio.playShortNote(note.n, durSec, 0.56);
            continue;
          }
          if (earliestBeat === Infinity) earliestBeat = note.b;
          if (note.b <= earliestBeat + 0.08) {
            pendingAtLine.push(note);
          }
        } else {
          break;
        }
      }

      if (pendingAtLine.length > 0) {
        if (!this.isWaiting) {
          this.isWaiting = true;
          this.cb.onWaitingChange(true);
        }
        this.keyboard.setTargetNotes(pendingAtLine.map((n) => n.n));
      } else {
        if (this.isWaiting) {
          this.isWaiting = false;
          this.cb.onWaitingChange(false);
        }
        // Gently preview upcoming note within next 0.7 beats
        const upcoming = [];
        for (let i = 0; i < this.notes.length; i++) {
          const note = this.notes[i];
          if (note.status !== 'pending') continue;
          if (note.b <= this.currentBeat + 0.75) {
            upcoming.push(note.n);
            if (upcoming.length >= 2) break;
          } else {
            break;
          }
        }
        this.keyboard.setTargetNotes(upcoming);
      }
    }

    _updateDemo(dtBeats) {
      const prevBeat = this.currentBeat - dtBeats;
      const nowBeat = this.currentBeat;

      for (let i = 0; i < this.notes.length; i++) {
        const note = this.notes[i];
        const noteEnd = note.b + note.d;

        if (note.status === 'pending' && note.b <= nowBeat && note.b >= prevBeat - 0.5) {
          note.status = 'hit';
          this.audio.noteOn(note.n, 0.78);
          this.keyboard.setDemoActive(note.n, true);
          this.demoPlayingIds.add(note.id);
          this._spawnSparkle(note.n);
        } else if (this.demoPlayingIds.has(note.id) && nowBeat >= noteEnd) {
          this.demoPlayingIds.delete(note.id);
          // Only release if another active demo note isn't holding the same pitch
          let stillHeld = false;
          this.demoPlayingIds.forEach((otherId) => {
            if (this.notes[otherId] && this.notes[otherId].n === note.n) {
              stillHeld = true;
            }
          });
          if (!stillHeld) {
            this.audio.noteOff(note.n);
            this.keyboard.setDemoActive(note.n, false);
          }
        }
      }
    }

    _updateChallenge() {
      const upcoming = [];
      for (let i = 0; i < this.notes.length; i++) {
        const note = this.notes[i];
        if (note.status !== 'pending') continue;
        if (note.b < this.currentBeat - 0.58) {
          note.status = 'missed';
        } else if (note.b <= this.currentBeat + 0.65) {
          upcoming.push(note.n);
        }
      }
      this.keyboard.setTargetNotes(upcoming);
    }

    _spawnSparkle(midi) {
      const keyRect = this._getCachedKeyRect(midi);
      if (!keyRect) return;
      this._dirtyWhileWaiting = true;
      const cx = keyRect.x + keyRect.width / 2;
      const cy = this.height - 6;
      const color = MT.getNoteColor(midi);

      // Cap total active particles at 48 so fast passages stay silky smooth on older iPads
      if (this.particles.length > 48) {
        this.particles.splice(0, this.particles.length - 40);
      }

      for (let i = 0; i < 8; i++) {
        const angle = -Math.PI * (0.15 + Math.random() * 0.7);
        const speed = 55 + Math.random() * 95;
        this.particles.push({
          x: cx + (Math.random() - 0.5) * keyRect.width * 0.5,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 1,
          size: 3 + Math.random() * 3.5,
          color: color,
        });
      }
    }

    _finishSong() {
      this.pause();
      this.keyboard.setTargetNotes([]);
      this.cb.onWaitingChange(false);
      this.cb.onProgress(1);

      const total = this.notes.length;
      const hitCount = this.notes.filter((n) => n.status === 'hit').length;
      const accuracy = total > 0 ? Math.round((hitCount / total) * 100) : 100;

      let stars = 0;
      if (this.practiceMode === 'demo') {
        stars = 0;
      } else if (this.practiceMode === 'wait') {
        // Wait mode always completes all notes; reward generously!
        stars = this.wrongTaps <= Math.max(4, Math.floor(total * 0.15)) ? 3 : 2;
      } else {
        if (accuracy >= 88) stars = 3;
        else if (accuracy >= 65) stars = 2;
        else if (accuracy >= 35) stars = 1;
      }

      if (this.practiceMode !== 'demo') {
        this.audio.playUiChime('complete');
      }

      this.cb.onComplete({
        song: this.song,
        mode: this.practiceMode,
        total,
        hitCount,
        accuracy,
        stars,
      });
    }

    _loop(now) {
      if (!this.isPlaying) {
        this.rafId = null;
        return;
      }

      const dtSec = Math.min(0.05, Math.max(0, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;

      const bpm = (this.song && this.song.bpm ? this.song.bpm : 96) * this.speed;
      const dtBeats = (bpm / 60) * dtSec;

      if (this.practiceMode === 'wait') {
        this._updateWaitTargets();
        if (!this.isWaiting) {
          this.currentBeat += dtBeats;
          this._updateWaitTargets();
        }
      } else if (this.practiceMode === 'demo') {
        this.currentBeat += dtBeats;
        this._updateDemo(dtBeats);
      } else {
        this.currentBeat += dtBeats;
        this._updateChallenge();
      }

      // Update particles
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        p.vy += 180 * dtSec;
        p.life -= dtSec * 2.1;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
        }
      }

      const progress = Math.max(0, Math.min(1, this.currentBeat / this.totalBeats));
      this._emitProgress(progress);
      this._emitStaffSnapshot(false);

      // Handle A-B loop wrap seamlessly
      if (this.loopA !== null && this.loopB !== null && this.currentBeat >= this.loopB + 0.15) {
        this._jumpToLoopStart();
        this._dirtyWhileWaiting = true;
      }

      // Skip redundant Canvas GPU redraws when paused in Wait mode with no active particles
      if (!this.isWaiting || this.particles.length > 0 || this._dirtyWhileWaiting) {
        this.render();
        this._dirtyWhileWaiting = false;
      }

      if (this.loopB === null && this.currentBeat >= this.totalBeats + 0.65) {
        this._finishSong();
        return;
      }

      this.rafId = window.requestAnimationFrame(this._boundLoop);
    }

    render() {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      if (!w || !h) return;

      ctx.clearRect(0, 0, w, h);

      this._ensureLayoutCache();
      const lanes = this._cachedLanes;

      // 1. Subtle lane guide lines
      for (let i = 0; i < lanes.length; i++) {
        const lane = lanes[i];
        if (lane.isC) {
          ctx.fillStyle = 'rgba(79, 70, 229, 0.035)';
          ctx.fillRect(lane.x, 0, lane.width, h);
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(lane.x) + 0.5, 0);
        ctx.lineTo(Math.round(lane.x) + 0.5, h);
        ctx.stroke();
      }

      // Horizontal beat grid lines
      const pxPerBeat = h / this.beatsVisible;
      const firstGridBeat = Math.ceil(this.currentBeat);
      const lastGridBeat = Math.floor(this.currentBeat + this.beatsVisible + 1);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      for (let b = firstGridBeat; b <= lastGridBeat; b++) {
        if (b < 0) continue;
        const y = h - (b - this.currentBeat) * pxPerBeat;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(w, Math.round(y) + 0.5);
        ctx.stroke();
      }

      // 2. Falling notes
      for (let i = 0; i < this.notes.length; i++) {
        const note = this.notes[i];
        const noteEnd = note.b + note.d;
        if (noteEnd < this.currentBeat - 0.4) continue;
        if (note.b > this.currentBeat + this.beatsVisible + 0.5) break;

        const keyRect = this._getCachedKeyRect(note.n);
        if (!keyRect) continue;

        const yBottom = h - (note.b - this.currentBeat) * pxPerBeat;
        const rawHeight = Math.max(22, note.d * pxPerBeat - 4);
        const yTop = yBottom - rawHeight;

        const pad = keyRect.isBlack ? 1.5 : 4;
        const bx = keyRect.x + pad;
        const bw = Math.max(10, keyRect.width - pad * 2);
        const radius = Math.min(9, bw / 2, rawHeight / 2);

        const baseColor = MT.getNoteColor(note.n);
        ctx.save();
        if (note.status === 'hit') {
          ctx.globalAlpha = 0.35;
        } else if (note.status === 'missed') {
          ctx.globalAlpha = 0.28;
        } else {
          ctx.globalAlpha = 0.95;
        }

        ctx.fillStyle = note.status === 'missed' ? '#94A3B8' : baseColor;
        this._roundRect(ctx, bx, yTop, bw, rawHeight, radius);
        ctx.fill();

        // Top glossy highlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        this._roundRect(ctx, bx + 2, yTop + 2, Math.max(4, bw - 4), Math.min(8, rawHeight * 0.35), Math.min(5, radius));
        ctx.fill();

        // Note label inside bar
        if (this.labelMode !== 'none' && bw >= 22 && rawHeight >= 22) {
          const text = MT.formatKeyLabel(note.n, this.labelMode);
          if (text) {
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '700 ' + (bw < 32 ? 10 : 12) + 'px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, bx + bw / 2, yBottom - Math.min(rawHeight / 2, 16));
          }
        }
        ctx.restore();
      }

      // 3. Bottom hit line
      ctx.fillStyle = this.isWaiting ? 'rgba(79, 70, 229, 0.35)' : 'rgba(79, 70, 229, 0.16)';
      ctx.fillRect(0, h - 4, w, 4);

      // 4. Particles
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.WaterfallPlayer = WaterfallPlayer;
})(window);
