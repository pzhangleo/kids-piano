(function (global) {
  'use strict';

  const MT = global.PianoApp.MusicTheory;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Map pitch class (0..11) to diatonic step within octave (0=C .. 6=B) and sharp accidental
  const PC_TO_DIATONIC = [
    { step: 0, sharp: false }, // C
    { step: 0, sharp: true },  // C#
    { step: 1, sharp: false }, // D
    { step: 1, sharp: true },  // D#
    { step: 2, sharp: false }, // E
    { step: 3, sharp: false }, // F
    { step: 3, sharp: true },  // F#
    { step: 4, sharp: false }, // G
    { step: 4, sharp: true },  // G#
    { step: 5, sharp: false }, // A
    { step: 5, sharp: true },  // A#
    { step: 6, sharp: false }, // B
  ];

  // Diatonic indices: C4 (Middle C) = 4 * 7 + 0 = 28
  // Treble staff lines (bottom -> top): E4(30), G4(32), B4(34), D5(36), F5(38)
  // Bass staff lines (bottom -> top):   G2(18), B2(20), D3(22), F3(24), A3(26)
  const TREBLE_BOTTOM = 30; // E4
  const TREBLE_TOP = 38;    // F5
  const TREBLE_MID = 34;    // B4
  const BASS_BOTTOM = 18;   // G2
  const BASS_TOP = 26;      // A3
  const BASS_MID = 22;      // D3

  function midiToStaffPos(midi) {
    const pc = MT.getPitchClass(midi);
    const oct = MT.getOctave(midi);
    const info = PC_TO_DIATONIC[pc];
    return {
      midi: midi,
      diatonic: oct * 7 + info.step,
      sharp: info.sharp,
      clef: midi >= 60 ? 'treble' : 'bass',
    };
  }

  function el(tag, attrs, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      const keys = Object.keys(attrs);
      for (let i = 0; i < keys.length; i++) {
        node.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  /**
   * Draw a crisp vector Treble Clef (G clef) anchored to the G4 line (2nd line from bottom).
   * lineSpacing = distance between two adjacent staff lines.
   */
  function drawTrebleClef(parent, x, topLineY, lineSpacing, color) {
    const s = lineSpacing;
    // Reference coordinates in normalized units where 1 unit = lineSpacing,
    // topLineY = 0 (F5), bottomLineY = 4 (E4), G4 line = 3.
    const g = el('g', {
      transform: 'translate(' + x + ',' + topLineY + ') scale(' + (s / 10) + ')',
      fill: 'none',
      stroke: color,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }, parent);

    // Classic stylized G-clef stroke wrapping G4 (y=30)
    el('path', {
      d: [
        'M 11 33',
        'C 7 32, 5.5 27.5, 9 25',
        'C 13 22.2, 18.5 25.5, 18 30.8',
        'C 17.5 36.2, 11.5 39.2, 6.2 37.2',
        'C 0.5 35, -0.5 27.2, 3.8 21.2',
        'C 8.5 14.8, 16.2 9.5, 15.8 0.5',
        'C 15.5 -6.5, 11.8 -11.5, 9.6 -9.8',
        'C 7.2 -7.8, 8.2 1.2, 9.5 11.5',
        'L 12.2 44.5',
        'C 12.6 49.5, 9.8 52.8, 6.2 52.5',
        'C 3.2 52.2, 1.8 49.8, 3.2 47.6',
      ].join(' '),
      'stroke-width': '2.45',
    }, g);

    // Small terminal dot at bottom tail
    el('circle', {
      cx: '3.6',
      cy: '47.6',
      r: '2.0',
      fill: color,
      stroke: 'none',
    }, g);
  }

  /**
   * Draw a crisp vector Bass Clef (F clef) anchored to the F3 line (4th line from bottom, y=1*s).
   */
  function drawBassClef(parent, x, topLineY, lineSpacing, color) {
    const s = lineSpacing;
    const g = el('g', {
      transform: 'translate(' + x + ',' + topLineY + ') scale(' + (s / 10) + ')',
      fill: 'none',
      stroke: color,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }, parent);

    // Starting dot on F3 (y = 10)
    el('circle', {
      cx: '5.5',
      cy: '10.2',
      r: '3.1',
      fill: color,
      stroke: 'none',
    }, g);

    // Curved ear arching over top line down toward bottom
    el('path', {
      d: 'M 4.5 9.2 C 5.2 2.2, 14.5 0.2, 17.2 7.8 C 19.6 14.8, 14.5 25.5, 3.2 33.2',
      'stroke-width': '2.8',
    }, g);

    // Two dots straddling F3 line (y = 5 and y = 15)
    el('circle', { cx: '22.8', cy: '5.2', r: '1.9', fill: color, stroke: 'none' }, g);
    el('circle', { cx: '22.8', cy: '15.2', r: '1.9', fill: color, stroke: 'none' }, g);
  }

  /**
   * Draw a crisp Piano Brace `{` connecting treble and bass staves.
   */
  function drawBrace(parent, x, topY, bottomY, color) {
    const midY = (topY + bottomY) / 2;
    const h = bottomY - topY;
    const w = Math.min(11, h * 0.12);
    const d = [
      'M', x + w, topY,
      'C', x + w * 0.15, topY + h * 0.06, x + w * 0.2, midY - h * 0.1, x, midY,
      'C', x + w * 0.2, midY + h * 0.1, x + w * 0.15, bottomY - h * 0.06, x + w, bottomY,
    ].join(' ');
    el('path', {
      d: d,
      fill: 'none',
      stroke: color,
      'stroke-width': '2.1',
      'stroke-linecap': 'round',
    }, parent);
  }

  /**
   * Draw a sharp accidental (#) centered at (x, y).
   */
  function drawSharp(parent, x, y, lineSpacing, color, opacity) {
    const s = lineSpacing;
    const g = el('g', {
      transform: 'translate(' + x + ',' + y + ') scale(' + (s / 10) + ')',
      stroke: color,
      'stroke-linecap': 'round',
      opacity: opacity !== undefined ? opacity : 1,
    }, parent);

    el('line', { x1: '-2.4', y1: '-6.5', x2: '-2.4', y2: '6.8', 'stroke-width': '1.35' }, g);
    el('line', { x1: '2.2', y1: '-7.2', x2: '2.2', y2: '6.2', 'stroke-width': '1.35' }, g);
    el('line', { x1: '-5.2', y1: '-1.6', x2: '5.2', y2: '-3.6', 'stroke-width': '2.1' }, g);
    el('line', { x1: '-5.2', y1: '3.6', x2: '5.2', y2: '1.6', 'stroke-width': '2.1' }, g);
  }

  /**
   * Compute Y coordinate for a diatonic note on a given staff.
   */
  function diatonicToY(diatonic, clef, staffTopY, lineSpacing) {
    const topDiatonic = clef === 'treble' ? TREBLE_TOP : BASS_TOP;
    const stepsDown = topDiatonic - diatonic;
    return staffTopY + stepsDown * (lineSpacing / 2);
  }

  /**
   * Draw ledger lines for a note outside the 5 staff lines.
   */
  function drawLedgerLines(parent, cx, diatonic, clef, staffTopY, lineSpacing, color, opacity) {
    const bottomD = clef === 'treble' ? TREBLE_BOTTOM : BASS_BOTTOM;
    const topD = clef === 'treble' ? TREBLE_TOP : BASS_TOP;
    const halfW = lineSpacing * 0.92;
    const strokeW = Math.max(1.2, lineSpacing * 0.12);

    if (diatonic < bottomD) {
      for (let d = bottomD - 2; d >= diatonic; d -= 2) {
        const y = diatonicToY(d, clef, staffTopY, lineSpacing);
        el('line', {
          x1: cx - halfW,
          y1: y,
          x2: cx + halfW,
          y2: y,
          stroke: color,
          'stroke-width': strokeW,
          'stroke-linecap': 'round',
          opacity: opacity !== undefined ? opacity : 1,
        }, parent);
      }
    } else if (diatonic > topD) {
      for (let d = topD + 2; d <= diatonic; d += 2) {
        const y = diatonicToY(d, clef, staffTopY, lineSpacing);
        el('line', {
          x1: cx - halfW,
          y1: y,
          x2: cx + halfW,
          y2: y,
          stroke: color,
          'stroke-width': strokeW,
          'stroke-linecap': 'round',
          opacity: opacity !== undefined ? opacity : 1,
        }, parent);
      }
    }
  }

  /**
   * Draw a chord/group of notes at a given X column on either grand or single staff.
   * items: Array of { midi, color, opacity, ring, label, hollow }
   */
  function drawNoteColumn(parent, items, x, layout) {
    if (!items || items.length === 0) return;

    // Split by clef
    const byClef = { treble: [], bass: [] };
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const pos = midiToStaffPos(it.midi);
      const clef = layout.mode === 'single' ? layout.singleClef : pos.clef;
      byClef[clef].push(Object.assign({}, it, pos, { clef: clef }));
    }

    ['treble', 'bass'].forEach((clef) => {
      const list = byClef[clef];
      if (list.length === 0) return;
      const staffTopY = clef === 'treble' ? layout.trebleTopY : layout.bassTopY;
      if (staffTopY === null) return;

      // Sort low -> high diatonic for collision detection (2nd intervals)
      list.sort((a, b) => a.diatonic - b.diatonic);

      const s = layout.lineSpacing;
      const rx = s * 0.58;
      const ry = s * 0.42;
      const midD = clef === 'treble' ? TREBLE_MID : BASS_MID;

      // Decide stem direction for the column: if average >= mid line, stem down
      let sumD = 0;
      for (let i = 0; i < list.length; i++) sumD += list[i].diatonic;
      const avgD = sumD / list.length;
      const stemUp = avgD < midD;

      // Offset noteheads on adjacent diatonic steps (2nds)
      let prevShifted = false;
      for (let i = 0; i < list.length; i++) {
        if (i > 0 && list[i].diatonic - list[i - 1].diatonic <= 1 && !prevShifted) {
          list[i].dx = stemUp ? rx * 1.82 : -rx * 1.82;
          prevShifted = true;
        } else {
          list[i].dx = 0;
          prevShifted = false;
        }
        list[i].cx = x + list[i].dx;
        list[i].cy = diatonicToY(list[i].diatonic, clef, staffTopY, s);
      }

      // Draw ledger lines first (behind noteheads)
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        drawLedgerLines(
          parent,
          n.cx,
          n.diatonic,
          clef,
          staffTopY,
          s,
          layout.ledgerColor,
          n.opacity !== undefined ? n.opacity : 1
        );
      }

      // Draw shared stem if enabled
      if (layout.showStems !== false) {
        const lowest = list[0];
        const highest = list[list.length - 1];
        const stemLen = s * 2.9;
        const stemColor = list.length === 1 ? list[0].color : layout.stemColor;
        const stemOpacity = list[0].opacity !== undefined ? list[0].opacity : 1;
        const stemX = stemUp ? x + rx * 0.88 : x - rx * 0.88;
        const y1 = stemUp ? lowest.cy : highest.cy;
        const y2 = stemUp ? highest.cy - stemLen : lowest.cy + stemLen;

        el('line', {
          x1: stemX,
          y1: y1,
          x2: stemX,
          y2: y2,
          stroke: stemColor,
          'stroke-width': Math.max(1.35, s * 0.14),
          'stroke-linecap': 'round',
          opacity: stemOpacity,
        }, parent);
      }

      // Draw sharps (stagger horizontally if close vertically)
      let sharpSlot = 0;
      let lastSharpD = -999;
      for (let i = list.length - 1; i >= 0; i--) {
        const n = list[i];
        if (!n.sharp) continue;
        if (Math.abs(n.diatonic - lastSharpD) <= 3) {
          sharpSlot = (sharpSlot + 1) % 2;
        } else {
          sharpSlot = 0;
        }
        lastSharpD = n.diatonic;
        const sharpX = x - rx * 2.15 - sharpSlot * (s * 0.82);
        drawSharp(parent, sharpX, n.cy, s, n.color, n.opacity !== undefined ? n.opacity : 1);
      }

      // Draw noteheads + optional glow ring + optional label
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        const op = n.opacity !== undefined ? n.opacity : 1;

        if (n.ring) {
          el('ellipse', {
            cx: n.cx,
            cy: n.cy,
            rx: rx * 1.48,
            ry: ry * 1.55,
            fill: n.color,
            opacity: 0.22,
            transform: 'rotate(-16 ' + n.cx + ' ' + n.cy + ')',
          }, parent);
        }

        el('ellipse', {
          cx: n.cx,
          cy: n.cy,
          rx: rx,
          ry: ry,
          fill: n.hollow ? '#FFFFFF' : n.color,
          stroke: n.hollow ? n.color : 'none',
          'stroke-width': n.hollow ? Math.max(1.8, s * 0.18) : 0,
          opacity: op,
          transform: 'rotate(-18 ' + n.cx + ' ' + n.cy + ')',
        }, parent);

        if (n.label) {
          const textNode = el('text', {
            x: n.cx,
            y: stemUp ? n.cy + s * 1.45 : n.cy - s * 1.05,
            'text-anchor': 'middle',
            'font-size': Math.max(9.5, s * 0.92),
            'font-weight': '700',
            fill: n.color,
            opacity: op,
          }, parent);
          textNode.textContent = n.label;
        }
      }
    });
  }

  /**
   * Reusable SVG Staff View component.
   * Supports:
   * - 'grand': Treble + Bass staves with piano brace (Free Play & Practice strip)
   * - 'single': Single Treble or Bass staff (Note Quiz sight-reading)
   */
  class StaffView {
    constructor(containerEl, options) {
      this.container = containerEl;
      this.opts = Object.assign({
        mode: 'grand',       // 'grand' | 'single'
        width: 280,
        height: 126,
        lineSpacing: 8,
        staffGap: 26,
        rainbow: true,
        showLabels: false,
        labelMode: 'solfege',
        compact: false,
      }, options || {});

      this._lastSignature = '';
      this._svg = el('svg', {
        class: 'staff-svg',
        viewBox: '0 0 ' + this.opts.width + ' ' + this.opts.height,
        preserveAspectRatio: 'xMidYMid meet',
        'aria-hidden': 'true',
      });
      this.container.innerHTML = '';
      this.container.appendChild(this._svg);

      this._bgGroup = el('g', { class: 'staff-bg' }, this._svg);
      this._notesGroup = el('g', { class: 'staff-notes' }, this._svg);

      this._layout = null;
      this._currentSingleClef = 'treble';
      this._renderBackground(this._currentSingleClef);
    }

    setOptions(patch) {
      Object.assign(this.opts, patch);
      this._lastSignature = '';
      this._renderBackground(this._currentSingleClef);
    }

    _computeLayout(singleClef) {
      const w = this.opts.width;
      const h = this.opts.height;
      const s = this.opts.lineSpacing;
      const staffH = s * 4;
      const leftPad = this.opts.mode === 'grand' ? 18 : 14;
      const rightPad = 14;
      const clefEndX = leftPad + s * 3.8;

      if (this.opts.mode === 'single') {
        const topY = Math.round((h - staffH) / 2);
        return {
          mode: 'single',
          singleClef: singleClef || 'treble',
          width: w,
          height: h,
          lineSpacing: s,
          leftPad: leftPad,
          rightPad: rightPad,
          clefEndX: clefEndX,
          trebleTopY: singleClef === 'bass' ? null : topY,
          bassTopY: singleClef === 'bass' ? topY : null,
          lineColor: '#94A3B8',
          clefColor: '#334155',
          ledgerColor: '#64748B',
          stemColor: '#334155',
          showStems: !this.opts.compact,
        };
      }

      const gap = this.opts.staffGap;
      const totalH = staffH * 2 + gap;
      const trebleTopY = Math.round((h - totalH) / 2);
      const bassTopY = trebleTopY + staffH + gap;

      return {
        mode: 'grand',
        singleClef: null,
        width: w,
        height: h,
        lineSpacing: s,
        leftPad: leftPad,
        rightPad: rightPad,
        clefEndX: clefEndX,
        trebleTopY: trebleTopY,
        bassTopY: bassTopY,
        lineColor: '#94A3B8',
        clefColor: '#334155',
        ledgerColor: '#64748B',
        stemColor: '#334155',
        showStems: !this.opts.compact,
      };
    }

    _renderBackground(singleClef) {
      this._currentSingleClef = singleClef || 'treble';
      const layout = this._computeLayout(this._currentSingleClef);
      this._layout = layout;
      this._svg.setAttribute('viewBox', '0 0 ' + layout.width + ' ' + layout.height);
      this._bgGroup.innerHTML = '';

      const x1 = layout.leftPad;
      const x2 = layout.width - layout.rightPad;
      const s = layout.lineSpacing;

      const drawFiveLines = (topY) => {
        for (let i = 0; i < 5; i++) {
          const y = topY + i * s;
          el('line', {
            x1: x1,
            y1: y,
            x2: x2,
            y2: y,
            stroke: layout.lineColor,
            'stroke-width': 1,
          }, this._bgGroup);
        }
      };

      if (layout.mode === 'grand') {
        drawFiveLines(layout.trebleTopY);
        drawFiveLines(layout.bassTopY);

        // Left & right connecting barlines
        const topY = layout.trebleTopY;
        const bottomY = layout.bassTopY + s * 4;
        el('line', {
          x1: x1,
          y1: topY,
          x2: x1,
          y2: bottomY,
          stroke: layout.clefColor,
          'stroke-width': 1.5,
        }, this._bgGroup);
        el('line', {
          x1: x2,
          y1: topY,
          x2: x2,
          y2: bottomY,
          stroke: layout.lineColor,
          'stroke-width': 1.2,
        }, this._bgGroup);

        drawBrace(this._bgGroup, x1 - 11, topY, bottomY, layout.clefColor);
        drawTrebleClef(this._bgGroup, x1 + 5, layout.trebleTopY, s, layout.clefColor);
        drawBassClef(this._bgGroup, x1 + 6, layout.bassTopY, s, layout.clefColor);
      } else {
        const topY = layout.singleClef === 'bass' ? layout.bassTopY : layout.trebleTopY;
        drawFiveLines(topY);
        el('line', {
          x1: x1,
          y1: topY,
          x2: x1,
          y2: topY + s * 4,
          stroke: layout.clefColor,
          'stroke-width': 1.5,
        }, this._bgGroup);
        el('line', {
          x1: x2,
          y1: topY,
          x2: x2,
          y2: topY + s * 4,
          stroke: layout.lineColor,
          'stroke-width': 1.2,
        }, this._bgGroup);

        if (layout.singleClef === 'bass') {
          drawBassClef(this._bgGroup, x1 + 6, topY, s, layout.clefColor);
        } else {
          drawTrebleClef(this._bgGroup, x1 + 5, topY, s, layout.clefColor);
        }
      }
    }

    /**
     * Render a single chord / note set (used in Free Play and Quiz).
     * notes: Array of MIDI numbers or { midi, color, opacity, ring, label, hollow }
     * extraOpts: { singleClef, ghost, neutralColor, wrongMidi }
     */
    renderChord(notes, extraOpts) {
      const opts = extraOpts || {};
      const list = notes || [];

      if (this.opts.mode === 'single') {
        const desiredClef =
          opts.singleClef ||
          (list.length > 0 ? (typeof list[0] === 'number' ? list[0] : list[0].midi) < 60 ? 'bass' : 'treble' : 'treble');
        if (desiredClef !== this._currentSingleClef) {
          this._renderBackground(desiredClef);
          this._lastSignature = '';
        }
      }

      const sig = JSON.stringify({
        t: 'chord',
        n: list,
        g: !!opts.ghost,
        nc: opts.neutralColor || '',
        w: opts.wrongMidi || null,
        r: this.opts.rainbow,
        lm: this.opts.labelMode,
        sl: this.opts.showLabels,
      });
      if (sig === this._lastSignature) return;
      this._lastSignature = sig;

      this._notesGroup.innerHTML = '';

      const layout = this._layout;
      const centerX = layout.clefEndX + (layout.width - layout.rightPad - layout.clefEndX) * 0.48;

      const enriched = list.map((item) => {
        const midi = typeof item === 'number' ? item : item.midi;
        const baseColor = opts.neutralColor
          ? opts.neutralColor
          : this.opts.rainbow
            ? MT.getNoteColor(midi)
            : '#4F46E5';
        return {
          midi: midi,
          color: (typeof item === 'object' && item.color) || baseColor,
          opacity: opts.ghost ? 0.36 : (typeof item === 'object' && item.opacity !== undefined ? item.opacity : 1),
          ring: !opts.ghost && (typeof item === 'object' ? item.ring !== false : true),
          hollow: typeof item === 'object' ? !!item.hollow : false,
          label:
            typeof item === 'object' && item.label !== undefined
              ? item.label
              : this.opts.showLabels && this.opts.labelMode !== 'none'
                ? MT.formatKeyLabel(midi, this.opts.labelMode)
                : '',
        };
      });

      drawNoteColumn(this._notesGroup, enriched, centerX, layout);

      // Optional wrong-note comparison marker (used in Quiz staff mode)
      if (typeof opts.wrongMidi === 'number') {
        const wrongX = centerX + layout.lineSpacing * 3.8;
        drawNoteColumn(
          this._notesGroup,
          [{
            midi: opts.wrongMidi,
            color: '#EF4444',
            opacity: 0.85,
            ring: false,
            hollow: true,
            label: MT.formatKeyLabel(opts.wrongMidi, 'solfege'),
          }],
          wrongX,
          layout
        );
      }
    }

    /**
     * Render a horizontal ribbon of chord columns (used in Waterfall Practice live sync).
     * columns: Array of { midis: number[], state: 'past' | 'active' | 'upcoming' }
     * activeIndex: index in columns corresponding to the playhead (default 0)
     */
    renderSequence(columns, activeIndex) {
      const cols = columns || [];
      const idx = activeIndex || 0;
      const sig = JSON.stringify({
        t: 'seq',
        c: cols,
        i: idx,
        r: this.opts.rainbow,
        lm: this.opts.labelMode,
        sl: this.opts.showLabels,
      });
      if (sig === this._lastSignature) return;
      this._lastSignature = sig;

      this._notesGroup.innerHTML = '';
      const layout = this._layout;
      const usableLeft = layout.clefEndX + 18;
      const usableRight = layout.width - layout.rightPad - 18;
      const maxSlots = 9;
      const stepX = (usableRight - usableLeft) / Math.max(1, maxSlots - 1);

      // Subtle vertical playhead highlight at slot 0 (or activeIndex)
      const playheadX = usableLeft + idx * stepX;
      const topY = layout.trebleTopY !== null ? layout.trebleTopY - 8 : layout.bassTopY - 8;
      const botY =
        layout.bassTopY !== null
          ? layout.bassTopY + layout.lineSpacing * 4 + 8
          : layout.trebleTopY + layout.lineSpacing * 4 + 8;

      el('rect', {
        x: playheadX - 15,
        y: topY,
        width: 30,
        height: botY - topY,
        rx: 7,
        fill: '#4F46E5',
        opacity: 0.08,
      }, this._notesGroup);

      el('line', {
        x1: playheadX,
        y1: topY,
        x2: playheadX,
        y2: botY,
        stroke: '#4F46E5',
        'stroke-width': 1.4,
        'stroke-dasharray': '3 3',
        opacity: 0.45,
      }, this._notesGroup);

      for (let c = 0; c < Math.min(cols.length, maxSlots); c++) {
        const col = cols[c];
        const colX = usableLeft + c * stepX;
        const isActive = col.state === 'active';
        const isPast = col.state === 'past';

        const items = col.midis.map((midi) => {
          const noteColor = this.opts.rainbow ? MT.getNoteColor(midi) : '#4F46E5';
          return {
            midi: midi,
            color: isActive ? noteColor : isPast ? '#94A3B8' : '#334155',
            opacity: isActive ? 1 : isPast ? 0.4 : 0.82,
            ring: isActive,
            label:
              isActive && this.opts.showLabels && this.opts.labelMode !== 'none'
                ? MT.formatKeyLabel(midi, this.opts.labelMode)
                : '',
          };
        });

        drawNoteColumn(this._notesGroup, items, colX, layout);
      }
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.StaffView = StaffView;
  global.PianoApp.StaffUtils = {
    midiToStaffPos,
  };
})(window);
