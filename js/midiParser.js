(function (global) {
  'use strict';

  /**
   * Minimal zero-dependency Standard MIDI File (.mid/.midi) binary parser.
   * Supports Format 0 and Format 1, extracts melody/piano notes and BPM.
   */
  function parseMidiBuffer(arrayBuffer, fallbackTitle) {
    const view = new DataView(arrayBuffer);
    let offset = 0;

    function readStr(len) {
      let s = '';
      for (let i = 0; i < len; i++) {
        s += String.fromCharCode(view.getUint8(offset + i));
      }
      offset += len;
      return s;
    }

    function readUint32() {
      const v = view.getUint32(offset);
      offset += 4;
      return v;
    }

    function readUint16() {
      const v = view.getUint16(offset);
      offset += 2;
      return v;
    }

    function readUint8() {
      return view.getUint8(offset++);
    }

    function readVarLen() {
      let value = 0;
      let b;
      let count = 0;
      do {
        b = readUint8();
        value = (value << 7) | (b & 0x7f);
        count++;
      } while ((b & 0x80) && count < 4);
      return value;
    }

    if (arrayBuffer.byteLength < 14 || readStr(4) !== 'MThd') {
      throw new Error('不是有效的 MIDI 文件');
    }

    const headerLen = readUint32();
    const format = readUint16();
    const numTracks = readUint16();
    const division = readUint16();

    if (division & 0x8000) {
      throw new Error('暂不支持 SMPTE 时间格式的 MIDI 文件');
    }
    const ticksPerBeat = division || 480;
    offset = 8 + headerLen;

    let bpm = 100;
    let tempoFound = false;
    const allNotes = [];

    for (let t = 0; t < numTracks && offset + 8 <= arrayBuffer.byteLength; t++) {
      const chunkId = readStr(4);
      const chunkLen = readUint32();
      const trackEnd = Math.min(arrayBuffer.byteLength, offset + chunkLen);

      if (chunkId !== 'MTrk') {
        offset = trackEnd;
        continue;
      }

      let tick = 0;
      let runningStatus = 0;
      const openNotes = new Map(); // `${ch}_${note}` -> { tick, note }

      while (offset < trackEnd) {
        const delta = readVarLen();
        tick += delta;
        if (offset >= trackEnd) break;

        let status = view.getUint8(offset);
        if (status < 0x80) {
          status = runningStatus;
        } else {
          offset++;
          if (status < 0xf0) {
            runningStatus = status;
          }
        }

        if (status === 0xff) {
          // Meta event
          const metaType = readUint8();
          const len = readVarLen();
          if (metaType === 0x51 && len === 3 && !tempoFound) {
            const usPerBeat =
              (view.getUint8(offset) << 16) |
              (view.getUint8(offset + 1) << 8) |
              view.getUint8(offset + 2);
            if (usPerBeat > 0) {
              bpm = Math.max(50, Math.min(180, Math.round(60000000 / usPerBeat)));
              tempoFound = true;
            }
          }
          offset += len;
        } else if (status === 0xf0 || status === 0xf7) {
          // SysEx
          const len = readVarLen();
          offset += len;
        } else {
          const eventType = status & 0xf0;
          const channel = status & 0x0f;

          if (eventType === 0x90 || eventType === 0x80) {
            const note = readUint8();
            const velocity = readUint8();
            // Skip percussion channel (GM channel 10 -> index 9)
            if (channel !== 9 && note >= 24 && note <= 108) {
              const key = channel + '_' + note;
              const isNoteOn = eventType === 0x90 && velocity > 0;
              if (isNoteOn) {
                if (openNotes.has(key)) {
                  const prev = openNotes.get(key);
                  const durTicks = Math.max(ticksPerBeat * 0.15, tick - prev.tick);
                  allNotes.push({
                    n: prev.note,
                    b: prev.tick / ticksPerBeat,
                    d: durTicks / ticksPerBeat,
                  });
                }
                openNotes.set(key, { tick, note });
              } else if (openNotes.has(key)) {
                const prev = openNotes.get(key);
                const durTicks = Math.max(ticksPerBeat * 0.15, tick - prev.tick);
                allNotes.push({
                  n: prev.note,
                  b: prev.tick / ticksPerBeat,
                  d: durTicks / ticksPerBeat,
                });
                openNotes.delete(key);
              }
            }
          } else if (eventType === 0xc0 || eventType === 0xd0) {
            offset += 1;
          } else if (eventType === 0xa0 || eventType === 0xb0 || eventType === 0xe0) {
            offset += 2;
          } else {
            break;
          }
        }
      }

      // Close any hanging notes
      openNotes.forEach((prev) => {
        allNotes.push({
          n: prev.note,
          b: prev.tick / ticksPerBeat,
          d: 0.5,
        });
      });

      offset = trackEnd;
    }

    if (allNotes.length === 0) {
      throw new Error('该 MIDI 文件中没有找到可用的音符');
    }

    // Sort by start beat then pitch
    allNotes.sort((a, b) => a.b - b.b || a.n - b.n);

    // Shift so first note begins at beat 0
    const firstBeat = allNotes[0].b;
    const normalized = [];
    for (let i = 0; i < allNotes.length && normalized.length < 1500; i++) {
      const item = allNotes[i];
      normalized.push({
        n: item.n,
        b: Math.round((item.b - firstBeat) * 1000) / 1000,
        d: Math.round(Math.min(6, Math.max(0.18, item.d)) * 1000) / 1000,
      });
    }

    const cleanName = (fallbackTitle || '导入曲目').replace(/\.(mid|midi)$/i, '').slice(0, 32);

    return {
      id: 'custom_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      title: cleanName,
      subtitle: '本地导入 MIDI · 格式 ' + format,
      difficulty: 2,
      bpm: bpm,
      isCustom: true,
      notes: normalized,
    };
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.MidiParser = {
    parseMidiBuffer,
  };
})(window);
