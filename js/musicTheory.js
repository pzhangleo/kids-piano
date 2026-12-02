(function (global) {
  'use strict';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];
  const SOLFEGE = ['Do', '#Do', 'Re', '#Re', 'Mi', 'Fa', '#Fa', 'Sol', '#Sol', 'La', '#La', 'Si'];
  const JIANPU = ['1', '#1', '2', '#2', '3', '4', '#4', '5', '#5', '6', '#6', '7'];

  // Harmonious soft colors for C..B (black keys use deeper tones)
  const NOTE_COLORS = [
    '#EF6C6C', // C
    '#D95353', // C#
    '#F2994A', // D
    '#D97B29', // D#
    '#EAB308', // E
    '#34B37E', // F
    '#228F62', // F#
    '#38A3D1', // G
    '#2580A8', // G#
    '#6366F1', // A
    '#4F46E5', // A#
    '#A855F7', // B
  ];

  // Soft tint backgrounds for pressed white keys
  const NOTE_TINTS = [
    '#FDE8E8', // C
    '#FCD5D5', // C#
    '#FEF0E1', // D
    '#FDE2C4', // D#
    '#FEF7D6', // E
    '#E1F7ED', // F
    '#C7EEDD', // F#
    '#E0F4FC', // G
    '#C3E8F7', // G#
    '#E7E8FD', // A
    '#D5D7FB', // A#
    '#F3E8FF', // B
  ];

  // Fine horizontal offset for black keys relative to the boundary after their preceding white key
  const BLACK_KEY_OFFSETS = {
    1: 0.62,  // C#
    3: 0.68,  // D#
    6: 0.58,  // F#
    8: 0.64,  // G#
    10: 0.70, // A#
  };

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function isBlackKey(midi) {
    return IS_BLACK[((midi % 12) + 12) % 12];
  }

  function getPitchClass(midi) {
    return ((midi % 12) + 12) % 12;
  }

  function getOctave(midi) {
    return Math.floor(midi / 12) - 1;
  }

  function midiToNoteName(midi) {
    return NOTE_NAMES[getPitchClass(midi)] + getOctave(midi);
  }

  function getNoteColor(midi) {
    return NOTE_COLORS[getPitchClass(midi)];
  }

  function getNoteTint(midi) {
    return NOTE_TINTS[getPitchClass(midi)];
  }

  function formatKeyLabel(midi, mode) {
    if (mode === 'none') return '';
    const pc = getPitchClass(midi);
    const oct = getOctave(midi);
    if (mode === 'solfege') {
      return SOLFEGE[pc];
    }
    if (mode === 'jianpu') {
      const base = JIANPU[pc];
      if (oct >= 5) return base + '·';
      if (oct <= 3) return base + '.';
      return base;
    }
    if (mode === 'note') {
      return NOTE_NAMES[pc] + (pc === 0 ? oct : '');
    }
    return '';
  }

  function describeNote(midi) {
    const pc = getPitchClass(midi);
    const oct = getOctave(midi);
    return {
      midi: midi,
      name: NOTE_NAMES[pc] + oct,
      solfege: SOLFEGE[pc],
      jianpu: JIANPU[pc],
      octave: oct,
      isBlack: IS_BLACK[pc],
      color: NOTE_COLORS[pc],
      tint: NOTE_TINTS[pc],
    };
  }

  /**
   * Build list of MIDI notes for a white-key preset starting at baseC (e.g., 60 for C4).
   * size: 8 (1 octave: C..C), 15 (2 octaves: C..C), 22 (3 octaves: C..C)
   */
  function getKeyRange(size, baseOctave) {
    const octaves = size === 8 ? 1 : size === 22 ? 3 : 2;
    const startMidi = (baseOctave + 1) * 12; // C of baseOctave
    const endMidi = startMidi + octaves * 12; // inclusive top C
    const notes = [];
    for (let m = startMidi; m <= endMidi; m++) {
      notes.push(m);
    }
    return { startMidi, endMidi, notes, whiteCount: octaves * 7 + 1 };
  }

  /**
   * Compute optimal (size, baseOctave) so all notes in a song fit cleanly on screen.
   */
  function fitRangeForNotes(noteArray, preferredSize) {
    if (!noteArray || noteArray.length === 0) {
      return { size: preferredSize || 15, baseOctave: 4 };
    }
    let minMidi = Infinity;
    let maxMidi = -Infinity;
    for (let i = 0; i < noteArray.length; i++) {
      const n = noteArray[i].n;
      if (n < minMidi) minMidi = n;
      if (n > maxMidi) maxMidi = n;
    }

    const span = maxMidi - minMidi;
    let size = preferredSize || 15;
    if (span > 24) {
      size = 22;
    } else if (span > 12 && size === 8) {
      size = 15;
    }

    // Try finding a C-based octave that covers [minMidi, maxMidi]
    const octaves = size === 8 ? 1 : size === 22 ? 3 : 2;
    let baseOctave = Math.floor(minMidi / 12) - 1;
    baseOctave = Math.max(2, Math.min(5, baseOctave));

    // If maxMidi still exceeds top C, upgrade size to 22
    if (maxMidi > (baseOctave + 1 + octaves) * 12 && size < 22) {
      size = 22;
      baseOctave = Math.max(2, Math.min(4, Math.floor(minMidi / 12) - 1));
    }

    return { size, baseOctave };
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.MusicTheory = {
    NOTE_NAMES,
    IS_BLACK,
    SOLFEGE,
    JIANPU,
    NOTE_COLORS,
    NOTE_TINTS,
    BLACK_KEY_OFFSETS,
    midiToFreq,
    isBlackKey,
    getPitchClass,
    getOctave,
    midiToNoteName,
    getNoteColor,
    getNoteTint,
    formatKeyLabel,
    describeNote,
    getKeyRange,
    fitRangeForNotes,
  };
})(window);
