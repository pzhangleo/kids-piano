(function (global) {
  'use strict';

  const MT = global.PianoApp.MusicTheory;

  // Computer keyboard mapping (relative to starting C of current view)
  const PC_KEY_OFFSETS = {
    KeyA: 0,  // C
    KeyW: 1,  // C#
    KeyS: 2,  // D
    KeyE: 3,  // D#
    KeyD: 4,  // E
    KeyF: 5,  // F
    KeyT: 6,  // F#
    KeyG: 7,  // G
    KeyY: 8,  // G#
    KeyH: 9,  // A
    KeyU: 10, // A#
    KeyJ: 11, // B
    KeyK: 12, // C+1
    KeyO: 13, // C#+1
    KeyL: 14, // D+1
    KeyP: 15, // D#+1
    Semicolon: 16, // E+1
    Quote: 17,     // F+1
  };

  class PianoKeyboard {
    constructor(containerEl, options) {
      this.container = containerEl;
      this.opts = Object.assign({
        keySize: 15,
        baseOctave: 4,
        labelMode: 'solfege',
        rainbow: true,
        onNoteOn: function () {},
        onNoteOff: function () {},
        onRangeChange: function () {},
      }, options || {});

      this.range = MT.getKeyRange(this.opts.keySize, this.opts.baseOctave);
      this.keyElements = new Map(); // midi -> DOM element
      this.keyLayouts = new Map();  // midi -> { leftPct, widthPct, isBlack }
      this.whiteMidis = [];
      this.blackLayouts = [];

      // Input state
      this.activePointers = new Map(); // pointerId -> midi
      this.activePcKeys = new Map();   // code -> midi
      this.holdCounts = new Map();     // midi -> count of user inputs
      this.demoActive = new Set();     // midi notes currently held by demo playback
      this.targetNotes = new Set();    // midi notes highlighted as targets
      this._cachedRect = null;

      this.render();
      this._bindEvents();
    }

    invalidateRectCache() {
      this._cachedRect = null;
    }

    _getRect() {
      if (!this._cachedRect || this._cachedRect.width === 0) {
        this._cachedRect = this.container.getBoundingClientRect();
      }
      return this._cachedRect;
    }

    setOptions(patch) {
      const needRebuild =
        (patch.keySize !== undefined && patch.keySize !== this.opts.keySize) ||
        (patch.baseOctave !== undefined && patch.baseOctave !== this.opts.baseOctave);

      Object.assign(this.opts, patch);

      if (needRebuild) {
        this.releaseAllUserNotes();
        this.range = MT.getKeyRange(this.opts.keySize, this.opts.baseOctave);
        this.render();
        this.opts.onRangeChange(this.getRangeInfo());
      } else {
        this._updateKeyAppearances();
      }
    }

    getRangeInfo() {
      return {
        keySize: this.opts.keySize,
        baseOctave: this.opts.baseOctave,
        startMidi: this.range.startMidi,
        endMidi: this.range.endMidi,
        startName: MT.midiToNoteName(this.range.startMidi),
        endName: MT.midiToNoteName(this.range.endMidi),
        whiteCount: this.range.whiteCount,
      };
    }

    shiftOctave(delta) {
      const maxOctave = this.opts.keySize === 22 ? 4 : this.opts.keySize === 15 ? 5 : 6;
      const next = Math.max(2, Math.min(maxOctave, this.opts.baseOctave + delta));
      if (next !== this.opts.baseOctave) {
        this.setOptions({ baseOctave: next });
        return true;
      }
      return false;
    }

    render() {
      this.container.innerHTML = '';
      this.keyElements.clear();
      this.keyLayouts.clear();
      this.whiteMidis = [];
      this.blackLayouts = [];

      const notes = this.range.notes;
      const whiteCount = this.range.whiteCount;
      const whiteWidthPct = 100 / whiteCount;
      const blackWidthPct = whiteWidthPct * 0.62;

      let whiteIndex = 0;
      const frag = document.createDocumentFragment();

      for (let i = 0; i < notes.length; i++) {
        const midi = notes[i];
        const isBlack = MT.isBlackKey(midi);
        const pc = MT.getPitchClass(midi);
        const color = MT.getNoteColor(midi);
        const tint = MT.getNoteTint(midi);

        let leftPct;
        let widthPct;

        if (!isBlack) {
          leftPct = whiteIndex * whiteWidthPct;
          widthPct = whiteWidthPct;
          this.whiteMidis.push(midi);
          whiteIndex++;
        } else {
          const offsetRatio = MT.BLACK_KEY_OFFSETS[pc] || 0.65;
          leftPct = (whiteIndex - 1 + offsetRatio) * whiteWidthPct - blackWidthPct / 2;
          widthPct = blackWidthPct;
          this.blackLayouts.push({ midi, leftPct, widthPct });
        }

        this.keyLayouts.set(midi, { leftPct, widthPct, isBlack });

        const el = document.createElement('div');
        el.className = 'piano-key ' + (isBlack ? 'black' : 'white');
        el.dataset.midi = String(midi);
        el.style.left = leftPct + '%';
        el.style.width = widthPct + '%';
        el.style.setProperty('--key-color', color);
        el.style.setProperty('--key-active-bg', tint);
        el.style.setProperty('--key-target-bg', tint);

        const labelEl = document.createElement('span');
        labelEl.className = 'key-label';
        el.appendChild(labelEl);

        if (!isBlack && pc === 0) {
          const subEl = document.createElement('span');
          subEl.className = 'key-sub-c';
          subEl.textContent = 'C' + MT.getOctave(midi);
          el.appendChild(subEl);
        }

        this.keyElements.set(midi, el);
        frag.appendChild(el);
      }

      this.container.appendChild(frag);
      this.invalidateRectCache();
      this._updateKeyAppearances();
    }

    _updateKeyAppearances() {
      const labelMode = this.opts.labelMode;
      const rainbow = this.opts.rainbow;

      this.keyElements.forEach((el, midi) => {
        const isBlack = MT.isBlackKey(midi);
        el.classList.toggle('rainbow', rainbow && !isBlack);
        el.classList.toggle('target', this.targetNotes.has(midi));
        el.classList.toggle('active', (this.holdCounts.get(midi) || 0) > 0 || this.demoActive.has(midi));

        const labelEl = el.querySelector('.key-label');
        if (labelEl) {
          // Hide black key labels in compact 22-key mode if mode is solfege to keep it super clean
          if (isBlack && (labelMode === 'none' || (this.opts.keySize >= 22 && labelMode === 'solfege'))) {
            labelEl.textContent = '';
          } else {
            labelEl.textContent = MT.formatKeyLabel(midi, labelMode);
          }
        }
      });
    }

    _isRotatedLandscape() {
      return document.body.classList.contains('force-landscape-rotated');
    }

    /**
     * Returns pixel X and width of a MIDI key relative to a target DOMRect (e.g., waterfall canvas).
     */
    getKeyRectRelativeTo(midi, targetRect) {
      const layout = this.keyLayouts.get(midi);
      if (!layout) return null;
      const kbRect = this._getRect();
      const rotated = this._isRotatedLandscape();
      const offsetX = rotated ? (kbRect.top - targetRect.top) : (kbRect.left - targetRect.left);
      const kbWidth = rotated ? kbRect.height : kbRect.width;
      return {
        x: offsetX + (layout.leftPct / 100) * kbWidth,
        width: (layout.widthPct / 100) * kbWidth,
        isBlack: layout.isBlack,
      };
    }

    getWhiteLaneRectsRelativeTo(targetRect) {
      const kbRect = this._getRect();
      const rotated = this._isRotatedLandscape();
      const offsetX = rotated ? (kbRect.top - targetRect.top) : (kbRect.left - targetRect.left);
      const kbWidth = rotated ? kbRect.height : kbRect.width;
      const list = [];
      for (let i = 0; i < this.whiteMidis.length; i++) {
        const midi = this.whiteMidis[i];
        const layout = this.keyLayouts.get(midi);
        list.push({
          midi,
          isC: MT.getPitchClass(midi) === 0,
          x: offsetX + (layout.leftPct / 100) * kbWidth,
          width: (layout.widthPct / 100) * kbWidth,
        });
      }
      return list;
    }

    setTargetNotes(midiIterable) {
      const next = new Set(midiIterable || []);
      this.targetNotes.forEach((m) => {
        if (!next.has(m)) {
          const el = this.keyElements.get(m);
          if (el) el.classList.remove('target');
        }
      });
      next.forEach((m) => {
        const el = this.keyElements.get(m);
        if (el) el.classList.add('target');
      });
      this.targetNotes = next;
    }

    setDemoActive(midi, active) {
      if (active) {
        this.demoActive.add(midi);
      } else {
        this.demoActive.delete(midi);
      }
      const el = this.keyElements.get(midi);
      if (el) {
        el.classList.toggle('active', (this.holdCounts.get(midi) || 0) > 0 || this.demoActive.has(midi));
      }
    }

    clearDemoActive() {
      this.demoActive.forEach((m) => {
        const el = this.keyElements.get(m);
        if (el) {
          el.classList.toggle('active', (this.holdCounts.get(m) || 0) > 0);
        }
      });
      this.demoActive.clear();
    }

    flashWrong(midi) {
      const el = this.keyElements.get(midi);
      if (!el) return;
      el.classList.add('wrong');
      window.setTimeout(() => {
        el.classList.remove('wrong');
      }, 240);
    }

    _hitTest(clientX, clientY) {
      const rect = this._getRect();
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null;
      }

      const rotated = this._isRotatedLandscape();
      const relXPct = rotated
        ? ((clientY - rect.top) / rect.height) * 100
        : ((clientX - rect.left) / rect.width) * 100;
      const relYPct = rotated
        ? ((rect.right - clientX) / rect.width) * 100
        : ((clientY - rect.top) / rect.height) * 100;

      // Check black keys first in upper 60%
      if (relYPct <= 60) {
        for (let i = 0; i < this.blackLayouts.length; i++) {
          const bk = this.blackLayouts[i];
          if (relXPct >= bk.leftPct && relXPct <= bk.leftPct + bk.widthPct) {
            return bk.midi;
          }
        }
      }

      // Otherwise white key
      const idx = Math.floor((relXPct / 100) * this.whiteMidis.length);
      if (idx >= 0 && idx < this.whiteMidis.length) {
        return this.whiteMidis[idx];
      }
      return null;
    }

    _pressNote(midi) {
      const prev = this.holdCounts.get(midi) || 0;
      this.holdCounts.set(midi, prev + 1);
      if (prev === 0) {
        const el = this.keyElements.get(midi);
        if (el) el.classList.add('active');
        this.opts.onNoteOn(midi);
      }
    }

    _releaseNote(midi) {
      const prev = this.holdCounts.get(midi) || 0;
      if (prev <= 1) {
        this.holdCounts.delete(midi);
        const el = this.keyElements.get(midi);
        if (el && !this.demoActive.has(midi)) {
          el.classList.remove('active');
        }
        if (prev === 1) {
          this.opts.onNoteOff(midi);
        }
      } else {
        this.holdCounts.set(midi, prev - 1);
      }
    }

    releaseAllUserNotes() {
      const activeNotes = Array.from(this.holdCounts.keys());
      this.activePointers.clear();
      this.activePcKeys.clear();
      this.holdCounts.clear();
      activeNotes.forEach((midi) => {
        const el = this.keyElements.get(midi);
        if (el && !this.demoActive.has(midi)) {
          el.classList.remove('active');
        }
        this.opts.onNoteOff(midi);
      });
    }

    getActiveUserNotes() {
      return Array.from(this.holdCounts.keys()).sort((a, b) => a - b);
    }

    _bindEvents() {
      // Prevent iOS Safari scroll/zoom/multitasking gesture delay on keyboard
      this.container.addEventListener('touchstart', (e) => {
        e.preventDefault();
      }, { passive: false });
      this.container.addEventListener('touchmove', (e) => {
        e.preventDefault();
      }, { passive: false });
      this.container.addEventListener('contextmenu', (e) => {
        e.preventDefault();
      });

      this.container.addEventListener('pointerdown', (e) => {
        if (e.button && e.button !== 0) return;
        e.preventDefault();
        // Refresh cached rect once on initial touch down, then reuse for all 240Hz pointermove events
        this._cachedRect = this.container.getBoundingClientRect();
        try {
          this.container.setPointerCapture(e.pointerId);
        } catch (_) {}

        const midi = this._hitTest(e.clientX, e.clientY);
        if (midi !== null) {
          this.activePointers.set(e.pointerId, midi);
          this._pressNote(midi);
        }
      });

      this.container.addEventListener('pointermove', (e) => {
        if (!this.activePointers.has(e.pointerId)) return;
        const prevMidi = this.activePointers.get(e.pointerId);
        const nextMidi = this._hitTest(e.clientX, e.clientY);
        if (nextMidi !== prevMidi) {
          if (prevMidi !== null) this._releaseNote(prevMidi);
          if (nextMidi !== null) {
            this.activePointers.set(e.pointerId, nextMidi);
            this._pressNote(nextMidi);
          } else {
            this.activePointers.set(e.pointerId, null);
          }
        }
      });

      const endPointer = (e) => {
        if (!this.activePointers.has(e.pointerId)) return;
        const prevMidi = this.activePointers.get(e.pointerId);
        this.activePointers.delete(e.pointerId);
        if (prevMidi !== null) {
          this._releaseNote(prevMidi);
        }
      };

      this.container.addEventListener('pointerup', endPointer);
      this.container.addEventListener('pointercancel', endPointer);
      this.container.addEventListener('lostpointercapture', endPointer);

      // Computer keyboard support
      window.addEventListener('keydown', (e) => {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

        const offset = PC_KEY_OFFSETS[e.code];
        if (offset === undefined) return;
        const midi = this.range.startMidi + offset;
        if (midi > this.range.endMidi) return;

        this.activePcKeys.set(e.code, midi);
        this._pressNote(midi);
      });

      window.addEventListener('keyup', (e) => {
        if (!this.activePcKeys.has(e.code)) return;
        const midi = this.activePcKeys.get(e.code);
        this.activePcKeys.delete(e.code);
        this._releaseNote(midi);
      });

      window.addEventListener('resize', () => this.invalidateRectCache());
      window.addEventListener('orientationchange', () => this.invalidateRectCache());
      window.addEventListener('blur', () => this.releaseAllUserNotes());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.releaseAllUserNotes();
      });
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.PianoKeyboard = PianoKeyboard;
})(window);
