(function (global) {
  'use strict';

  const App = global.PianoApp;
  const MT = App.MusicTheory;
  const Storage = App.Storage;

  function $(id) {
    return document.getElementById(id);
  }

  document.addEventListener('DOMContentLoaded', function () {
    const prefs = Storage.loadPrefs();
    let customSongs = Storage.loadCustomSongs();
    let recordings = Storage.loadRecordings();
    let currentMode = 'free'; // 'free' | 'practice' | 'quiz'
    let currentSongFilter = 'all';
    let syncMetronome = false;
    let lastActivityAt = 0;
    let toastTimer = null;

    // Core modules
    const audio = new App.AudioEngine();
    audio.setTimbre(prefs.timbre);
    audio.setVolume(prefs.volume);
    audio.setSustain(!!prefs.sustain);

    const keyboard = new App.PianoKeyboard($('pianoKeyboard'), {
      keySize: prefs.keySize,
      baseOctave: prefs.baseOctave,
      labelMode: prefs.labelMode,
      rainbow: prefs.rainbow,
      onNoteOn: handleUserNoteOn,
      onNoteOff: handleUserNoteOff,
      onRangeChange: handleRangeChange,
    });

    const freeStaff = new App.StaffView($('freeStaffView'), {
      mode: 'grand',
      width: 248,
      height: 132,
      lineSpacing: 8,
      staffGap: 26,
      rainbow: prefs.rainbow,
      showLabels: false,
    });

    const practiceStaff = new App.StaffView($('practiceStaffView'), {
      mode: 'grand',
      width: 660,
      height: 110,
      lineSpacing: 6.4,
      staffGap: 20,
      rainbow: prefs.rainbow,
      showLabels: prefs.labelMode !== 'none',
      labelMode: prefs.labelMode,
      compact: true,
    });

    const quizStaff = new App.StaffView($('quizStaffView'), {
      mode: 'single',
      width: 224,
      height: 98,
      lineSpacing: 9.5,
      rainbow: false,
      showLabels: false,
    });

    let lastFreeNotes = [];
    let lastPracticeStaff = { columns: [], activeSlot: 0 };

    const waterfall = new App.WaterfallPlayer($('waterfallCanvas'), keyboard, audio, {
      onStateChange: function (playing) {
        $('playPauseBtn').textContent = playing ? '暂停' : '开始';
        syncPracticeMetronomeState(playing);
      },
      onProgress: function (ratio) {
        const pct = Math.round(ratio * 1000) / 10;
        $('practiceProgressBar').style.width = pct + '%';
        $('practiceSeekThumb').style.left = pct + '%';
        $('practiceSeekBar').setAttribute('aria-valuenow', String(Math.round(pct)));
      },
      onWaitingChange: function (waiting) {
        $('practiceHintPill').hidden = !waiting;
      },
      onLoopChange: function (loop) {
        updateLoopUi(loop);
      },
      onCountIn: function (num) {
        const overlay = $('countdownOverlay');
        if (num === null) {
          overlay.hidden = true;
          return;
        }
        const numEl = $('countdownNumber');
        numEl.textContent = String(num);
        // Re-trigger pop animation on each beat
        numEl.style.animation = 'none';
        void numEl.offsetWidth;
        numEl.style.animation = '';
        overlay.hidden = false;
      },
      onComplete: function (result) {
        if (result.stars > 0) {
          Storage.recordSongStars(result.song.id, result.stars);
          refreshStatsUi();
        }
        showPracticeResult(result);
      },
      onStaffUpdate: function (columns, activeSlot) {
        lastPracticeStaff = { columns: columns, activeSlot: activeSlot };
        if (prefs.showStaff !== false) {
          practiceStaff.renderSequence(columns, activeSlot);
        }
      },
    });
    waterfall.setLabelMode(prefs.labelMode);

    const recorder = new App.NoteRecorder(audio, keyboard, {
      onRecordStateChange: function (active) {
        const btn = $('recordBtn');
        btn.classList.toggle('recording', active);
        if (!active) {
          btn.textContent = '● 录音';
        }
      },
      onRecordTick: function (sec) {
        const mm = String(Math.floor(sec / 60)).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        $('recordBtn').textContent = '■ 停止 ' + mm + ':' + ss;
      },
      onPlaybackStateChange: function (playing, playingId) {
        updateRecordingsUi(playing, playingId);
      },
    });

    const quiz = new App.NoteQuiz(keyboard, audio, {
      onQuestionChange: function (q) {
        $('quizStreak').textContent = String(q.streak);
        $('quizScore').textContent = String(q.score);
        $('quizFeedback').textContent = '';
        $('quizFeedback').className = 'quiz-feedback';

        if (q.type === 'ear') {
          $('quizStaffWrap').hidden = true;
          $('quizMelodyWrap').hidden = true;
          $('quizPromptMain').hidden = false;
          $('quizPromptMain').textContent = '♪ 听一听';
          $('quizPromptSub').textContent = '仔细听刚才的声音，按下对应的琴键';
          $('quizReplaySoundBtn').textContent = '再听一遍';
          $('quizReplaySoundBtn').hidden = false;
        } else if (q.type === 'melody') {
          $('quizStaffWrap').hidden = true;
          $('quizMelodyWrap').hidden = false;
          $('quizPromptMain').hidden = true;
          $('quizMelodyBadge').textContent = '第 ' + q.level + ' 关 · ' + q.length + ' 个音';
          $('quizPromptSub').textContent = '仔细听旋律，从 ' + q.firstInfo.solfege + '（' + q.firstInfo.name + '）开始按顺序弹出来';
          $('quizReplaySoundBtn').textContent = '再听一遍';
          $('quizReplaySoundBtn').hidden = false;
        } else if (q.type === 'staff') {
          const clef = q.midi < 60 ? 'bass' : 'treble';
          $('quizStaffWrap').hidden = false;
          $('quizMelodyWrap').hidden = true;
          $('quizPromptMain').hidden = true;
          $('quizStaffBadge').textContent = clef === 'bass' ? '低音谱号' : '高音谱号';
          quizStaff.renderChord([q.midi], {
            singleClef: clef,
            neutralColor: '#1E2430',
          });
          $('quizPromptSub').textContent = '看五线谱位置，在下方按下对应的琴键';
          $('quizReplaySoundBtn').textContent = '听音提示';
          $('quizReplaySoundBtn').hidden = false;
        } else {
          $('quizStaffWrap').hidden = true;
          $('quizMelodyWrap').hidden = true;
          $('quizPromptMain').hidden = false;
          $('quizPromptMain').textContent = q.info.solfege + ' · ' + q.info.jianpu;
          $('quizPromptSub').textContent = '在下方找到并按下 ' + q.info.name.replace(/\d/, '') + ' 琴键';
          $('quizReplaySoundBtn').textContent = '再听一遍';
          $('quizReplaySoundBtn').hidden = true;
        }
      },
      onMelodyState: function (st) {
        const wrap = $('quizMelodyDots');
        wrap.innerHTML = '';
        st.notes.forEach((midi, idx) => {
          const slot = document.createElement('span');
          slot.className = 'melody-slot';
          const sol = MT.describeNote(midi).solfege;

          if (idx === st.playingIndex) {
            slot.classList.add('playing');
            slot.textContent = idx === 0 ? sol : '♪';
          } else if (idx < st.step) {
            slot.classList.add('done');
            slot.textContent = sol;
          } else if (idx === st.wrongIndex) {
            slot.classList.add('wrong');
            slot.textContent = idx === 0 ? sol : '?';
          } else if (idx === 0) {
            slot.classList.add('anchor');
            if (!st.isPlayingPrompt && st.step === 0) slot.classList.add('current');
            slot.textContent = sol;
          } else {
            if (!st.isPlayingPrompt && idx === st.step) slot.classList.add('current');
            slot.textContent = '?';
          }
          wrap.appendChild(slot);
        });

        if (st.isPlayingPrompt) {
          $('quizPromptSub').textContent = '先仔细听这段旋律…';
        } else if (st.notes.length > 0) {
          const first = MT.describeNote(st.notes[0]);
          $('quizPromptSub').textContent =
            st.step === 0
              ? '轮到你啦！从 ' + first.solfege + '（' + first.name + '）开始按顺序弹出来'
              : '已弹对 ' + st.step + ' / ' + st.notes.length + ' 个音，继续下一个！';
        }
      },
      onFeedback: function (fb) {
        $('quizStreak').textContent = String(fb.streak);
        $('quizScore').textContent = String(fb.score);
        const el = $('quizFeedback');
        el.textContent = fb.message;
        el.className = 'quiz-feedback ' + (fb.correct ? 'good' : 'try');

        if (fb.type === 'staff' && typeof fb.targetMidi === 'number') {
          const clef = fb.targetMidi < 60 ? 'bass' : 'treble';
          if (fb.correct) {
            quizStaff.renderChord(
              [{
                midi: fb.targetMidi,
                color: '#10B981',
                label: MT.formatKeyLabel(fb.targetMidi, 'solfege'),
              }],
              { singleClef: clef }
            );
          } else if (typeof fb.wrongMidi === 'number') {
            // Only draw wrong comparison note on the same clef to keep visual clean
            const wrongOnSameClef =
              (clef === 'treble' && fb.wrongMidi >= 53) ||
              (clef === 'bass' && fb.wrongMidi <= 67);
            quizStaff.renderChord([fb.targetMidi], {
              singleClef: clef,
              neutralColor: '#1E2430',
              wrongMidi: wrongOnSameClef ? fb.wrongMidi : undefined,
            });
          }
        }
      },
      onStarEarned: function (count) {
        Storage.addQuizStar(count);
        audio.playUiChime('success');
        refreshStatsUi();
      },
    });

    const metronome = new App.Metronome(audio, function (beatIndex, isAccent) {
      const dots = $('metronomeBeatDots').querySelectorAll('.beat-dot');
      dots.forEach((dot, idx) => {
        dot.classList.remove('active', 'accent');
        if (idx === beatIndex) {
          dot.classList.add(isAccent ? 'accent' : 'active');
        }
      });
    });

    // ==================== User Input Handlers ====================
    function handleUserNoteOn(midi) {
      lastActivityAt = Date.now();
      audio.noteOn(midi, 0.85);
      if (recorder.isRecording) {
        recorder.recordNoteOn(midi);
      }

      if (currentMode === 'free') {
        updateFreeNoteDisplay();
      } else if (currentMode === 'practice') {
        waterfall.handleUserNoteOn(midi);
      } else if (currentMode === 'quiz') {
        quiz.handleUserNoteOn(midi);
      }
    }

    function handleUserNoteOff(midi) {
      audio.noteOff(midi);
      if (recorder.isRecording) {
        recorder.recordNoteOff(midi);
      }
      if (currentMode === 'free') {
        updateFreeNoteDisplay();
      }
    }

    function updateFreeNoteDisplay() {
      const active = keyboard.getActiveUserNotes();
      if (active.length === 0) {
        if (prefs.showStaff !== false) {
          freeStaff.renderChord(lastFreeNotes, { ghost: true });
        }
        return;
      }

      lastFreeNotes = active.slice();
      const infos = active.map((m) => MT.describeNote(m));
      $('freeNoteMain').textContent = infos.map((i) => i.solfege).join('  ');
      $('freeNoteMain').style.color = infos.length === 1 ? infos[0].color : 'var(--text)';
      $('freeNoteSub').textContent = infos
        .map((i) => i.name + '（简谱 ' + i.jianpu + '）')
        .join(' · ');

      if (prefs.showStaff !== false) {
        freeStaff.renderChord(active, { ghost: false });
      }
    }

    function getStandardOctave(keySize) {
      return keySize === 22 ? 3 : 4;
    }

    function describeOctaveShift(info) {
      const diff = info.baseOctave - getStandardOctave(info.keySize);
      if (diff === 0) {
        return { kind: 'normal', label: '标准音调' };
      }
      if (diff < 0) {
        return {
          kind: 'low',
          label: diff === -1 ? '↓ 低八度 (-1)' : '↓↓ 低' + Math.abs(diff) + '个八度 (' + diff + ')',
        };
      }
      return {
        kind: 'high',
        label: diff === 1 ? '↑ 高八度 (+1)' : '↑↑ 高' + diff + '个八度 (+' + diff + ')',
      };
    }

    let rangeInitialized = false;

    function handleRangeChange(info) {
      $('rangeIndicator').textContent = info.startName + ' – ' + info.endName + ' · ' + info.keySize + '键';
      prefs.keySize = info.keySize;
      prefs.baseOctave = info.baseOctave;
      Storage.savePrefs(prefs);

      const maxOctave = info.keySize === 22 ? 4 : info.keySize === 15 ? 5 : 6;
      $('octaveDownBtn').disabled = info.baseOctave <= 2;
      $('octaveUpBtn').disabled = info.baseOctave >= maxOctave;

      const status = describeOctaveShift(info);
      const badge = $('octaveStatusBadge');
      badge.textContent = status.label;
      badge.className = 'octave-badge is-' + status.kind;
      if (rangeInitialized) {
        // Re-trigger pop animation so shift feels unmistakable
        void badge.offsetWidth;
        badge.classList.add('pop');
      }
      rangeInitialized = true;

      $('octaveResetBtn').hidden = status.kind === 'normal';
      $('octaveDownBtn').classList.toggle('is-low', status.kind === 'low');
      $('octaveUpBtn').classList.toggle('is-high', status.kind === 'high');

      syncKeySizeButtons(info.keySize);
      waterfall.invalidateLayout();
      if (currentMode === 'practice') {
        waterfall.render();
      } else if (currentMode === 'quiz') {
        if (quiz.quizType === 'melody' && quiz.melodyNotes.length > 0) {
          const outOfRange = quiz.melodyNotes.some((m) => m < info.startMidi || m > info.endMidi);
          if (outOfRange) quiz.nextQuestion();
        } else if (quiz.targetMidi !== null) {
          if (quiz.targetMidi < info.startMidi || quiz.targetMidi > info.endMidi) {
            quiz.nextQuestion();
          }
        }
      }
    }

    // ==================== Songs Management ====================
    function getAllSongs() {
      return App.Songs.concat(customSongs);
    }

    let currentSong = App.Songs[0];

    function selectSong(song, autoFitKeyboard) {
      currentSong = song;
      $('currentSongTitle').textContent = song.title;
      $('practiceResultOverlay').hidden = true;

      if (autoFitKeyboard !== false) {
        const fit = song.preferredRange || MT.fitRangeForNotes(song.notes, prefs.keySize);
        if (fit.size !== prefs.keySize || fit.baseOctave !== prefs.baseOctave) {
          keyboard.setOptions({ keySize: fit.size, baseOctave: fit.baseOctave });
        }
      }

      waterfall.loadSong(song);
      renderSongList();
    }

    function showPracticeResult(result) {
      const overlay = $('practiceResultOverlay');
      const starsEl = $('resultStars');
      const titleEl = $('resultTitle');
      const metaEl = $('resultMeta');

      if (result.mode === 'demo') {
        starsEl.textContent = '♪';
        titleEl.textContent = '示范演奏完毕';
        metaEl.textContent = '切到「等待跟弹」试试自己弹吧！';
      } else {
        const filled = '★'.repeat(result.stars);
        const empty = '☆'.repeat(3 - result.stars);
        starsEl.textContent = filled + empty;
        titleEl.textContent =
          result.stars === 3 ? '弹得真棒！' : result.stars === 2 ? '表现很不错！' : '完成练习啦！';
        metaEl.textContent =
          result.mode === 'wait'
            ? '完整弹完了《' + result.song.title + '》共 ' + result.total + ' 个音符'
            : '准确率 ' + result.accuracy + '% · 弹中 ' + result.hitCount + ' / ' + result.total + ' 个音符';
      }

      overlay.hidden = false;
    }

    function formatSongDuration(song) {
      const notes = song.notes || [];
      let maxBeat = 0;
      for (let i = 0; i < notes.length; i++) {
        const end = notes[i].b + notes[i].d;
        if (end > maxBeat) maxBeat = end;
      }
      const sec = Math.max(1, Math.round((maxBeat * 60) / (song.bpm || 96)));
      const mm = Math.floor(sec / 60);
      const ss = String(sec % 60).padStart(2, '0');
      return mm + ':' + ss;
    }

    function renderSongList() {
      const container = $('songList');
      const stats = Storage.loadStats();
      const all = getAllSongs();
      const filtered = all.filter((s) => {
        if (currentSongFilter === 'all') return true;
        if (currentSongFilter === 'classic') return s.category === 'classic';
        if (currentSongFilter === 'pop') return s.category === 'pop';
        if (currentSongFilter === 'custom') return !!s.isCustom;
        return !s.isCustom && String(s.difficulty) === currentSongFilter;
      });

      if (filtered.length === 0) {
        container.innerHTML = '<div class="empty-state">还没有导入曲谱，点击右上角「+ 导入 MIDI」添加吧</div>';
        return;
      }

      container.innerHTML = '';
      filtered.forEach((song) => {
        const item = document.createElement('div');
        item.className = 'song-item' + (currentSong && currentSong.id === song.id ? ' selected' : '');

        const earned = stats.songStars[song.id] || 0;
        const diffStars = '★'.repeat(song.difficulty || 1);
        const durText = formatSongDuration(song);

        const info = document.createElement('div');
        info.className = 'song-item-info';
        info.innerHTML =
          '<div class="song-item-title"></div>' +
          '<div class="song-item-meta"></div>';
        info.querySelector('.song-item-title').textContent = song.title;
        info.querySelector('.song-item-meta').textContent =
          (song.isCustom ? '导入曲目' : '难度 ' + diffStars) +
          ' · 时长 ' + durText + ' · ' + song.bpm + ' BPM · ' + song.notes.length + ' 音符' +
          (song.subtitle ? ' · ' + song.subtitle : '');

        const right = document.createElement('div');
        right.className = 'song-item-right';

        const starsSpan = document.createElement('span');
        starsSpan.className = 'song-stars';
        starsSpan.innerHTML =
          '<span class="earned">' + '★'.repeat(earned) + '</span>' +
          '★'.repeat(3 - earned);
        right.appendChild(starsSpan);

        if (song.isCustom) {
          const delBtn = document.createElement('button');
          delBtn.className = 'delete-song-btn';
          delBtn.type = 'button';
          delBtn.title = '删除导入曲目';
          delBtn.textContent = '删除';
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            customSongs = Storage.deleteCustomSong(song.id);
            if (currentSong && currentSong.id === song.id) {
              selectSong(App.Songs[0], false);
            } else {
              renderSongList();
            }
            showToast('已删除曲目');
          });
          right.appendChild(delBtn);
        }

        item.appendChild(info);
        item.appendChild(right);
        item.addEventListener('click', () => {
          selectSong(song, true);
          $('songModal').hidden = true;
          showToast('已选择《' + song.title + '》');
        });

        container.appendChild(item);
      });
    }

    // ==================== Mode Switching ====================
    function setMode(mode) {
      if (mode === currentMode) return;

      // Cleanup previous mode
      if (currentMode === 'free') {
        if (recorder.isRecording) {
          const saved = recorder.stopRecording(prefs.timbre);
          if (saved) {
            recordings = Storage.addRecording(saved);
            updateRecordingsUi(false, null);
          }
        }
        recorder.stopPlayback();
      } else if (currentMode === 'practice') {
        waterfall.pause();
        if (syncMetronome && metronome.isRunning) {
          metronome.stop();
          updateMetronomeUi();
        }
        keyboard.setTargetNotes([]);
        $('practiceHintPill').hidden = true;
      } else if (currentMode === 'quiz') {
        quiz.stop();
      }

      currentMode = mode;

      document.querySelectorAll('.mode-tab').forEach((btn) => {
        const isActive = btn.dataset.mode === mode;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', String(isActive));
      });

      $('stageFree').classList.toggle('active', mode === 'free');
      $('stagePractice').classList.toggle('active', mode === 'practice');
      $('stageQuiz').classList.toggle('active', mode === 'quiz');

      if (mode === 'practice') {
        // Defer resize one tick so layout has settled
        window.requestAnimationFrame(() => {
          waterfall.resize();
          selectSong(currentSong, true);
        });
      } else if (mode === 'quiz') {
        quiz.start();
      }
    }

    // ==================== UI Sync Helpers ====================
    function syncKeySizeButtons(size) {
      ['quickKeySize', 'settingsKeySize'].forEach((groupId) => {
        $(groupId).querySelectorAll('button').forEach((btn) => {
          btn.classList.toggle('active', Number(btn.dataset.size) === size);
        });
      });
    }

    function syncLabelMode(mode) {
      prefs.labelMode = mode;
      Storage.savePrefs(prefs);
      keyboard.setOptions({ labelMode: mode });
      waterfall.setLabelMode(mode);
      practiceStaff.setOptions({
        labelMode: mode,
        showLabels: mode !== 'none',
      });
      if (prefs.showStaff !== false) {
        practiceStaff.renderSequence(lastPracticeStaff.columns, lastPracticeStaff.activeSlot);
      }
      ['quickLabelMode', 'settingsLabelMode'].forEach((groupId) => {
        $(groupId).querySelectorAll('button').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.label === mode);
        });
      });
    }

    function syncRainbow(enabled) {
      prefs.rainbow = enabled;
      Storage.savePrefs(prefs);
      keyboard.setOptions({ rainbow: enabled });
      freeStaff.setOptions({ rainbow: enabled });
      practiceStaff.setOptions({ rainbow: enabled });
      if (prefs.showStaff !== false) {
        freeStaff.renderChord(
          keyboard.getActiveUserNotes().length > 0 ? keyboard.getActiveUserNotes() : lastFreeNotes,
          { ghost: keyboard.getActiveUserNotes().length === 0 }
        );
        practiceStaff.renderSequence(lastPracticeStaff.columns, lastPracticeStaff.activeSlot);
      }
      $('quickRainbowBtn').classList.toggle('active', enabled);
      $('settingsRainbowBtn').classList.toggle('active', enabled);
      $('settingsRainbowBtn').textContent = enabled ? '已开启' : '已关闭';
    }

    function syncShowStaff(enabled, notify) {
      prefs.showStaff = !!enabled;
      Storage.savePrefs(prefs);
      $('freeStaffCard').hidden = !prefs.showStaff;
      $('practiceStaffStrip').hidden = !prefs.showStaff;
      $('settingsStaffBtn').classList.toggle('active', prefs.showStaff);
      $('settingsStaffBtn').textContent = prefs.showStaff ? '已开启' : '已关闭';

      if (prefs.showStaff) {
        const active = keyboard.getActiveUserNotes();
        freeStaff.renderChord(active.length > 0 ? active : lastFreeNotes, { ghost: active.length === 0 });
        practiceStaff.renderSequence(lastPracticeStaff.columns, lastPracticeStaff.activeSlot);
      }
      if (currentMode === 'practice') {
        window.requestAnimationFrame(() => waterfall.resize());
      }
      if (notify) {
        showToast(prefs.showStaff ? '已开启五线谱同步显示' : '已隐藏同步五线谱');
      }
    }

    function syncSustain(enabled, notify) {
      prefs.sustain = !!enabled;
      Storage.savePrefs(prefs);
      audio.setSustain(prefs.sustain);
      $('sustainBtn').classList.toggle('active', prefs.sustain);
      $('sustainBtn').textContent = prefs.sustain ? '延音 开' : '延音';
      if (notify) {
        showToast(prefs.sustain ? '延音踏板已开启（余音更饱满）' : '延音踏板已关闭');
      }
    }

    function updateLoopUi(loop) {
      const btn = $('abLoopBtn');
      const region = $('practiceLoopRegion');
      const pinA = $('practiceLoopMarkerA');
      const pinB = $('practiceLoopMarkerB');

      btn.classList.remove('loop-setting', 'loop-active');
      if (loop.ratioA === null) {
        btn.textContent = 'A-B 循环';
        region.hidden = true;
        pinA.hidden = true;
        pinB.hidden = true;
      } else if (loop.ratioB === null) {
        btn.textContent = 'A✓ 设B';
        btn.classList.add('loop-setting');
        pinA.style.left = (loop.ratioA * 100) + '%';
        pinA.hidden = false;
        pinB.hidden = true;
        region.hidden = true;
      } else {
        btn.textContent = '循环中 ✕';
        btn.classList.add('loop-active');
        pinA.style.left = (loop.ratioA * 100) + '%';
        pinB.style.left = (loop.ratioB * 100) + '%';
        region.style.left = (loop.ratioA * 100) + '%';
        region.style.width = Math.max(0.5, (loop.ratioB - loop.ratioA) * 100) + '%';
        pinA.hidden = false;
        pinB.hidden = false;
        region.hidden = false;
      }
    }

    function syncPracticeMetronomeState(playing) {
      if (!syncMetronome) return;
      if (playing && !waterfall.isCountingIn && currentSong) {
        const effBpm = Math.round((currentSong.bpm || 96) * waterfall.speed);
        setMetronomeBpm(effBpm);
        if (!metronome.isRunning) {
          metronome.start();
          updateMetronomeUi();
        }
      } else if ((!playing || waterfall.isCountingIn) && metronome.isRunning) {
        metronome.stop();
        updateMetronomeUi();
      }
    }

    function updateRecordingsUi(isPlayingBack, playingId) {
      $('recordingsCount').textContent = String(recordings.length);
      const playLastBtn = $('playLastRecBtn');
      playLastBtn.disabled = recordings.length === 0 && !isPlayingBack;
      playLastBtn.textContent = isPlayingBack ? '■ 停止' : '▶ 回放';
      renderRecordingsList(isPlayingBack, playingId);
    }

    function renderRecordingsList(isPlayingBack, playingId) {
      const listEl = $('recordingsList');
      if (!listEl) return;
      if (recordings.length === 0) {
        listEl.innerHTML = '<div class="empty-state">还没有录音，在自由弹奏点击「● 录音」录一段吧！</div>';
        return;
      }
      listEl.innerHTML = '';
      recordings.forEach((rec) => {
        const isThisPlaying = isPlayingBack && playingId === rec.id;
        const row = document.createElement('div');
        row.className = 'song-item' + (isThisPlaying ? ' selected' : '');

        const info = document.createElement('div');
        info.className = 'song-item-info';
        info.innerHTML = '<div class="song-item-title"></div><div class="song-item-meta"></div>';
        info.querySelector('.song-item-title').textContent = rec.title;
        info.querySelector('.song-item-meta').textContent =
          rec.durationSec + ' 秒 · ' + rec.noteCount + ' 个音符';

        const right = document.createElement('div');
        right.className = 'song-item-right';

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = isThisPlaying ? 'primary-btn small' : 'ghost-btn small';
        playBtn.textContent = isThisPlaying ? '■ 停止' : '▶ 播放';
        playBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isThisPlaying) {
            recorder.stopPlayback();
          } else {
            recorder.playRecording(rec);
          }
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'delete-song-btn';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isThisPlaying) recorder.stopPlayback();
          recordings = Storage.deleteRecording(rec.id);
          updateRecordingsUi(recorder.isPlayingBack, recorder.playingId);
          showToast('已删除录音');
        });

        right.appendChild(playBtn);
        right.appendChild(delBtn);
        row.appendChild(info);
        row.appendChild(right);
        listEl.appendChild(row);
      });
    }

    function refreshStatsUi() {
      const summary = Storage.getSummary();
      $('headerStarsCount').textContent = String(summary.totalStars);
      $('statTodayMin').textContent = String(summary.todayMin);
      $('statTotalStars').textContent = String(summary.totalStars);
      $('statDaysCount').textContent = String(Math.max(1, summary.daysCount));
      $('statCompletedSongs').textContent = String(summary.completedSongs);
    }

    function showToast(message) {
      const el = $('toast');
      el.textContent = message;
      el.hidden = false;
      if (toastTimer) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        el.hidden = true;
      }, 2200);
    }

    function closeAllPopovers() {
      $('metronomePopover').hidden = true;
      $('settingsPopover').hidden = true;
      $('metronomeBtn').setAttribute('aria-expanded', 'false');
      $('settingsBtn').setAttribute('aria-expanded', 'false');
    }

    function renderMetronomeDots(count) {
      const wrap = $('metronomeBeatDots');
      wrap.innerHTML = '';
      for (let i = 0; i < count; i++) {
        const dot = document.createElement('span');
        dot.className = 'beat-dot';
        wrap.appendChild(dot);
      }
    }

    // ==================== Event Bindings ====================
    // Mode tabs
    document.querySelectorAll('.mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.dataset.mode));
    });

    // Timbre
    $('timbreSelect').value = prefs.timbre;
    $('timbreSelect').addEventListener('change', (e) => {
      prefs.timbre = e.target.value;
      audio.setTimbre(prefs.timbre);
      Storage.savePrefs(prefs);
    });

    // Volume
    $('volumeSlider').value = String(Math.round(prefs.volume * 100));
    $('volumeSlider').addEventListener('input', (e) => {
      prefs.volume = Number(e.target.value) / 100;
      audio.setVolume(prefs.volume);
      Storage.savePrefs(prefs);
    });

    // Key size controls
    ['quickKeySize', 'settingsKeySize'].forEach((groupId) => {
      $(groupId).addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-size]');
        if (!btn) return;
        const size = Number(btn.dataset.size);
        const baseOctave = size === 22 && prefs.baseOctave > 4 ? 3 : prefs.baseOctave;
        keyboard.setOptions({ keySize: size, baseOctave });
      });
    });

    // Label mode controls
    ['quickLabelMode', 'settingsLabelMode'].forEach((groupId) => {
      $(groupId).addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-label]');
        if (!btn) return;
        syncLabelMode(btn.dataset.label);
      });
    });

    // Rainbow & Staff toggles
    $('quickRainbowBtn').addEventListener('click', () => syncRainbow(!prefs.rainbow));
    $('settingsRainbowBtn').addEventListener('click', () => syncRainbow(!prefs.rainbow));
    $('settingsStaffBtn').addEventListener('click', () => syncShowStaff(!prefs.showStaff, true));

    // Octave shift
    function notifyOctaveChange() {
      const info = keyboard.getRangeInfo();
      const status = describeOctaveShift(info);
      showToast('当前：' + status.label + '（' + info.startName + ' – ' + info.endName + '）');
    }

    $('octaveDownBtn').addEventListener('click', () => {
      if (keyboard.shiftOctave(-1)) notifyOctaveChange();
    });
    $('octaveUpBtn').addEventListener('click', () => {
      if (keyboard.shiftOctave(1)) notifyOctaveChange();
    });
    $('octaveResetBtn').addEventListener('click', () => {
      const std = getStandardOctave(prefs.keySize);
      if (prefs.baseOctave !== std) {
        keyboard.setOptions({ baseOctave: std });
        notifyOctaveChange();
      }
    });

    // Sustain pedal toggle (+ Spacebar shortcut on PC)
    $('sustainBtn').addEventListener('click', () => syncSustain(!prefs.sustain, true));
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.repeat) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      syncSustain(!prefs.sustain, true);
    });

    // Free Play Recorder controls
    $('recordBtn').addEventListener('click', () => {
      if (recorder.isRecording) {
        const saved = recorder.stopRecording(prefs.timbre);
        if (saved) {
          recordings = Storage.addRecording(saved);
          updateRecordingsUi(false, null);
          showToast('录音已保存（' + saved.noteCount + ' 个音符）');
        } else {
          showToast('没有录到琴键声音');
        }
      } else {
        recorder.startRecording();
        showToast('开始录音，弹完再点停止即可回放');
      }
    });

    $('playLastRecBtn').addEventListener('click', () => {
      if (recorder.isPlayingBack) {
        recorder.stopPlayback();
      } else if (recordings.length > 0) {
        recorder.playRecording(recordings[0]);
      }
    });

    $('openRecordingsBtn').addEventListener('click', () => {
      renderRecordingsList(recorder.isPlayingBack, recorder.playingId);
      $('recordingsModal').hidden = false;
    });

    $('closeRecordingsModalBtn').addEventListener('click', () => {
      $('recordingsModal').hidden = true;
    });

    $('recordingsModal').addEventListener('click', (e) => {
      if (e.target === $('recordingsModal')) $('recordingsModal').hidden = true;
    });

    // Popovers
    $('metronomeBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = $('metronomePopover').hidden;
      closeAllPopovers();
      $('metronomePopover').hidden = !willOpen;
      $('metronomeBtn').setAttribute('aria-expanded', String(willOpen));
    });

    $('settingsBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = $('settingsPopover').hidden;
      closeAllPopovers();
      $('settingsPopover').hidden = !willOpen;
      $('settingsBtn').setAttribute('aria-expanded', String(willOpen));
    });

    document.addEventListener('click', (e) => {
      if (
        !$('metronomePopover').contains(e.target) &&
        !$('settingsPopover').contains(e.target) &&
        !$('metronomeBtn').contains(e.target) &&
        !$('settingsBtn').contains(e.target)
      ) {
        closeAllPopovers();
      }
    });

    // Metronome controls
    function updateMetronomeUi() {
      $('metronomeToggleRunBtn').textContent = metronome.isRunning ? '停止' : '开启';
      $('metronomeDot').hidden = !metronome.isRunning;
      $('metronomeBtn').classList.toggle('active', metronome.isRunning);
      if (!metronome.isRunning) {
        $('metronomeBeatDots').querySelectorAll('.beat-dot').forEach((d) => {
          d.classList.remove('active', 'accent');
        });
      }
    }

    $('metronomeToggleRunBtn').addEventListener('click', () => {
      metronome.toggle();
      updateMetronomeUi();
    });

    function setMetronomeBpm(bpm) {
      metronome.setBpm(bpm);
      $('bpmSlider').value = String(metronome.bpm);
      $('bpmValue').textContent = String(metronome.bpm);
    }

    $('bpmSlider').addEventListener('input', (e) => setMetronomeBpm(Number(e.target.value)));
    $('bpmMinusBtn').addEventListener('click', () => setMetronomeBpm(metronome.bpm - 4));
    $('bpmPlusBtn').addEventListener('click', () => setMetronomeBpm(metronome.bpm + 4));

    $('meterControl').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-meter]');
      if (!btn) return;
      const beats = Number(btn.dataset.meter);
      metronome.setBeatsPerBar(beats);
      renderMetronomeDots(beats);
      $('meterControl').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });

    // Practice toolbar
    $('openSongModalBtn').addEventListener('click', () => {
      renderSongList();
      $('songModal').hidden = false;
    });

    $('closeSongModalBtn').addEventListener('click', () => {
      $('songModal').hidden = true;
    });

    $('songModal').addEventListener('click', (e) => {
      if (e.target === $('songModal')) $('songModal').hidden = true;
    });

    $('songFilterBar').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-filter]');
      if (!btn) return;
      currentSongFilter = btn.dataset.filter;
      $('songFilterBar').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderSongList();
    });

    // MIDI file upload
    $('midiFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;

      const reader = new FileReader();
      reader.onload = function (evt) {
        try {
          const song = App.MidiParser.parseMidiBuffer(evt.target.result, file.name);
          customSongs = Storage.addCustomSong(song);
          currentSongFilter = 'custom';
          $('songFilterBar').querySelectorAll('button').forEach((b) => {
            b.classList.toggle('active', b.dataset.filter === 'custom');
          });
          selectSong(song, true);
          $('songModal').hidden = true;
          showToast('已导入《' + song.title + '》（' + song.notes.length + ' 音符）');
        } catch (err) {
          showToast('导入失败：' + (err && err.message ? err.message : '文件格式不支持'));
        }
      };
      reader.readAsArrayBuffer(file);
    });

    $('practiceModeControl').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-pmode]');
      if (!btn) return;
      $('practiceResultOverlay').hidden = true;
      waterfall.setPracticeMode(btn.dataset.pmode);
      $('practiceModeControl').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });

    $('speedControl').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-speed]');
      if (!btn) return;
      waterfall.setSpeed(Number(btn.dataset.speed));
      $('speedControl').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      if (syncMetronome && currentSong) {
        setMetronomeBpm(Math.round((currentSong.bpm || 96) * waterfall.speed));
      }
    });

    // A-B Loop button
    $('abLoopBtn').addEventListener('click', () => {
      const st = waterfall.toggleLoopPoint();
      if (!st) return;
      if (st.loopA !== null && st.loopB === null) {
        showToast('已设起点 A，弹到终点再点一次设 B');
      } else if (st.loopA !== null && st.loopB !== null) {
        showToast('已开启 A-B 分段循环');
      } else {
        showToast('已取消 A-B 循环');
      }
    });

    // Sync metronome toggle in Practice mode
    $('syncMetronomeBtn').addEventListener('click', () => {
      syncMetronome = !syncMetronome;
      $('syncMetronomeBtn').classList.toggle('active', syncMetronome);
      if (syncMetronome && currentSong) {
        const effBpm = Math.round((currentSong.bpm || 96) * waterfall.speed);
        setMetronomeBpm(effBpm);
        if (waterfall.isPlaying && !metronome.isRunning) {
          metronome.start();
          updateMetronomeUi();
        }
        showToast('跟拍已开启（自动同步 ' + effBpm + ' BPM）');
      } else {
        if (metronome.isRunning) {
          metronome.stop();
          updateMetronomeUi();
        }
        showToast('跟拍已关闭');
      }
    });

    // Interactive seek bar (tap + drag, supports rotated forced-landscape mode too)
    const seekBar = $('practiceSeekBar');
    let isSeeking = false;
    function seekFromPoint(clientX, clientY) {
      const rect = seekBar.querySelector('.practice-seek-track').getBoundingClientRect();
      const rotated = document.body.classList.contains('force-landscape-rotated');
      const span = rotated ? rect.height : rect.width;
      if (span <= 0) return;
      const ratio = rotated
        ? Math.max(0, Math.min(1, (clientY - rect.top) / rect.height))
        : Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      $('practiceResultOverlay').hidden = true;
      waterfall.seekToRatio(ratio);
    }

    seekBar.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      isSeeking = true;
      try { seekBar.setPointerCapture(e.pointerId); } catch (_) {}
      seekFromPoint(e.clientX, e.clientY);
    });
    seekBar.addEventListener('pointermove', (e) => {
      if (!isSeeking) return;
      seekFromPoint(e.clientX, e.clientY);
    });
    const endSeek = () => { isSeeking = false; };
    seekBar.addEventListener('pointerup', endSeek);
    seekBar.addEventListener('pointercancel', endSeek);

    $('playPauseBtn').addEventListener('click', () => {
      $('practiceResultOverlay').hidden = true;
      waterfall.togglePlay();
    });

    $('restartBtn').addEventListener('click', () => {
      $('practiceResultOverlay').hidden = true;
      waterfall.reset();
      waterfall.play(true);
    });

    $('resultReplayBtn').addEventListener('click', () => {
      $('practiceResultOverlay').hidden = true;
      waterfall.reset();
      waterfall.play(true);
    });

    $('resultChooseBtn').addEventListener('click', () => {
      $('practiceResultOverlay').hidden = true;
      renderSongList();
      $('songModal').hidden = false;
    });

    // Quiz controls
    $('quizTypeControl').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-qtype]');
      if (!btn) return;
      quiz.setType(btn.dataset.qtype);
      $('quizTypeControl').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });

    $('quizReplaySoundBtn').addEventListener('click', () => quiz.replaySound());
    $('quizSkipBtn').addEventListener('click', () => quiz.nextQuestion());

    // Stats modal
    $('statsBtn').addEventListener('click', () => {
      refreshStatsUi();
      $('statsModal').hidden = false;
    });

    $('closeStatsModalBtn').addEventListener('click', () => {
      $('statsModal').hidden = true;
    });

    $('statsModal').addEventListener('click', (e) => {
      if (e.target === $('statsModal')) $('statsModal').hidden = true;
    });

    // Fullscreen toggle
    function isFullscreen() {
      return !!(document.fullscreenElement || document.webkitFullscreenElement);
    }

    function updateFullscreenUi() {
      const active = isFullscreen();
      $('fullscreenBtn').classList.toggle('active', active);
      $('fullscreenBtn').title = active ? '退出全屏' : '全屏';
      $('fsIconEnter').hidden = active;
      $('fsIconExit').hidden = !active;
      $('fsBtnLabel').textContent = active ? '退出' : '全屏';
      if (currentMode === 'practice') {
        window.requestAnimationFrame(() => waterfall.resize());
      }
    }

    $('fullscreenBtn').addEventListener('click', () => {
      const isStandalone =
        window.navigator.standalone === true ||
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
      if (isStandalone) {
        showToast('当前已处于全屏模式');
        return;
      }

      if (isFullscreen()) {
        const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
        if (exitFn) {
          try {
            const p = exitFn.call(document);
            if (p && p.catch) p.catch(() => {});
          } catch (_) {}
        }
      } else {
        const el = document.documentElement;
        const reqFn = el.requestFullscreen || el.webkitRequestFullscreen;
        if (!reqFn) {
          showToast('当前浏览器不支持一键全屏，可点「分享 → 添加到主屏幕」');
          return;
        }
        try {
          const p = reqFn.call(el);
          if (p && p.catch) {
            p.catch(() => {
              showToast('无法进入全屏，可点「分享 → 添加到主屏幕」');
            });
          }
        } catch (_) {
          showToast('无法进入全屏，可点「分享 → 添加到主屏幕」');
        }
      }
    });

    document.addEventListener('fullscreenchange', updateFullscreenUi);
    document.addEventListener('webkitfullscreenchange', updateFullscreenUi);

    // Forced Landscape Lock + Portrait hint
    let portraitDismissed = false;

    function tryNativeOrientationLock(lock) {
      if (!screen.orientation) return;
      if (lock && typeof screen.orientation.lock === 'function') {
        screen.orientation.lock('landscape').catch(() => {});
      } else if (!lock && typeof screen.orientation.unlock === 'function') {
        try { screen.orientation.unlock(); } catch (_) {}
      }
    }

    function applyLandscapeLock() {
      const isPortrait = window.innerHeight > window.innerWidth;
      const shouldRotate = !!prefs.lockLandscape && isPortrait;
      const prev = document.body.classList.contains('force-landscape-rotated');
      document.body.classList.toggle('force-landscape-rotated', shouldRotate);

      const isNarrowPortrait = !shouldRotate && isPortrait && window.innerWidth < 700;
      $('portraitBanner').hidden = portraitDismissed || !isNarrowPortrait;

      if (prev !== shouldRotate) {
        keyboard.invalidateRectCache();
        if (currentMode === 'practice') {
          window.requestAnimationFrame(() => waterfall.resize());
        }
      }
    }

    function syncLockLandscape(enabled, notify) {
      prefs.lockLandscape = !!enabled;
      Storage.savePrefs(prefs);
      $('lockLandscapeBtn').classList.toggle('active', prefs.lockLandscape);
      $('lockLandscapeBtn').textContent = prefs.lockLandscape ? '已开启' : '已关闭';
      tryNativeOrientationLock(prefs.lockLandscape);
      applyLandscapeLock();
      if (notify) {
        showToast(prefs.lockLandscape ? '已开启强制横屏（竖拿也保持横屏）' : '已关闭强制横屏');
      }
    }

    $('lockLandscapeBtn').addEventListener('click', () => {
      syncLockLandscape(!prefs.lockLandscape, true);
    });

    $('dismissPortraitBtn').addEventListener('click', () => {
      portraitDismissed = true;
      $('portraitBanner').hidden = true;
    });
    window.addEventListener('resize', applyLandscapeLock);
    window.addEventListener('orientationchange', () => {
      window.setTimeout(applyLandscapeLock, 80);
    });

    // Practice time tracker (records active time every 15s)
    window.setInterval(() => {
      const recentlyActive = Date.now() - lastActivityAt < 25000;
      if (recentlyActive || waterfall.isPlaying) {
        Storage.addPracticeSeconds(15);
        refreshStatsUi();
      }
    }, 15000);

    // Initial UI state
    syncKeySizeButtons(prefs.keySize);
    syncLabelMode(prefs.labelMode);
    syncRainbow(prefs.rainbow);
    syncShowStaff(prefs.showStaff !== false, false);
    syncSustain(!!prefs.sustain, false);
    syncLockLandscape(prefs.lockLandscape !== false, false);
    updateRecordingsUi(false, null);
    handleRangeChange(keyboard.getRangeInfo());
    refreshStatsUi();

    // Force update / pull latest from network (preserves localStorage stats & recordings)
    let isUpdatingApp = false;
    function forceUpdateApp() {
      if (isUpdatingApp) return;
      isUpdatingApp = true;
      $('topbarRefreshBtn').classList.add('spinning');
      showToast('正在连接服务器拉取最新版本…');

      // First verify network reachability so offline users don't lose the page
      fetch('./index.html?ping=' + Date.now(), { cache: 'reload' })
        .then((resp) => {
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          const tasks = [];
          if ('serviceWorker' in navigator) {
            tasks.push(
              navigator.serviceWorker
                .getRegistrations()
                .then((regs) => Promise.all(regs.map((r) => r.unregister())))
                .catch(() => {})
            );
          }
          if ('caches' in window) {
            tasks.push(
              caches
                .keys()
                .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
                .catch(() => {})
            );
          }
          return Promise.all(tasks).then(() => {
            const base = window.location.href.split('?')[0];
            window.location.replace(base + '?v=' + Date.now());
          });
        })
        .catch(() => {
          isUpdatingApp = false;
          $('topbarRefreshBtn').classList.remove('spinning');
          showToast('当前无法连接服务器，请检查 Wi-Fi 后重试');
        });
    }

    $('topbarRefreshBtn').addEventListener('click', forceUpdateApp);
    $('forceRefreshBtn').addEventListener('click', forceUpdateApp);

    // Register Service Worker for offline PWA caching (when served via HTTPS or localhost)
    if (
      'serviceWorker' in navigator &&
      (window.location.protocol === 'https:' ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1')
    ) {
      let swReloading = false;
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController && !swReloading) {
          swReloading = true;
          window.location.reload();
        }
      });

      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          if (reg && reg.update) reg.update().catch(() => {});
        })
        .catch(() => {});
    }
  });
})(window);
