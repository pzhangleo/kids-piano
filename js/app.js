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
    let currentMode = 'free'; // 'free' | 'practice' | 'quiz'
    let currentSongFilter = 'all';
    let lastActivityAt = 0;
    let toastTimer = null;

    // Core modules
    const audio = new App.AudioEngine();
    audio.setTimbre(prefs.timbre);
    audio.setVolume(prefs.volume);

    const keyboard = new App.PianoKeyboard($('pianoKeyboard'), {
      keySize: prefs.keySize,
      baseOctave: prefs.baseOctave,
      labelMode: prefs.labelMode,
      rainbow: prefs.rainbow,
      onNoteOn: handleUserNoteOn,
      onNoteOff: handleUserNoteOff,
      onRangeChange: handleRangeChange,
    });

    const waterfall = new App.WaterfallPlayer($('waterfallCanvas'), keyboard, audio, {
      onStateChange: function (playing) {
        $('playPauseBtn').textContent = playing ? '暂停' : '开始';
      },
      onProgress: function (ratio) {
        $('practiceProgressBar').style.width = Math.round(ratio * 100) + '%';
      },
      onWaitingChange: function (waiting) {
        $('practiceHintPill').hidden = !waiting;
      },
      onComplete: function (result) {
        if (result.stars > 0) {
          Storage.recordSongStars(result.song.id, result.stars);
          refreshStatsUi();
        }
        showPracticeResult(result);
      },
    });
    waterfall.setLabelMode(prefs.labelMode);

    const quiz = new App.NoteQuiz(keyboard, audio, {
      onQuestionChange: function (q) {
        $('quizStreak').textContent = String(q.streak);
        $('quizScore').textContent = String(q.score);
        $('quizFeedback').textContent = '';
        $('quizFeedback').className = 'quiz-feedback';

        if (q.type === 'ear') {
          $('quizPromptMain').textContent = '♪ 听一听';
          $('quizPromptSub').textContent = '仔细听刚才的声音，按下对应的琴键';
          $('quizReplaySoundBtn').hidden = false;
        } else {
          $('quizPromptMain').textContent = q.info.solfege + ' · ' + q.info.jianpu;
          $('quizPromptSub').textContent = '在下方找到并按下 ' + q.info.name.replace(/\d/, '') + ' 琴键';
          $('quizReplaySoundBtn').hidden = true;
        }
      },
      onFeedback: function (fb) {
        $('quizStreak').textContent = String(fb.streak);
        $('quizScore').textContent = String(fb.score);
        const el = $('quizFeedback');
        el.textContent = fb.message;
        el.className = 'quiz-feedback ' + (fb.correct ? 'good' : 'try');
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
      if (currentMode === 'free') {
        updateFreeNoteDisplay();
      }
    }

    function updateFreeNoteDisplay() {
      const active = keyboard.getActiveUserNotes();
      if (active.length === 0) return;

      const infos = active.map((m) => MT.describeNote(m));
      $('freeNoteMain').textContent = infos.map((i) => i.solfege).join('  ');
      $('freeNoteMain').style.color = infos.length === 1 ? infos[0].color : 'var(--text)';
      $('freeNoteSub').textContent = infos
        .map((i) => i.name + '（简谱 ' + i.jianpu + '）')
        .join(' · ');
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
      if (currentMode === 'practice') {
        waterfall.render();
      } else if (currentMode === 'quiz' && quiz.targetMidi !== null) {
        if (quiz.targetMidi < info.startMidi || quiz.targetMidi > info.endMidi) {
          quiz.nextQuestion();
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
        const fit = MT.fitRangeForNotes(song.notes, prefs.keySize);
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

    function renderSongList() {
      const container = $('songList');
      const stats = Storage.loadStats();
      const all = getAllSongs();
      const filtered = all.filter((s) => {
        if (currentSongFilter === 'all') return true;
        if (currentSongFilter === 'classic') return s.category === 'classic';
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

        const info = document.createElement('div');
        info.className = 'song-item-info';
        info.innerHTML =
          '<div class="song-item-title"></div>' +
          '<div class="song-item-meta"></div>';
        info.querySelector('.song-item-title').textContent = song.title;
        info.querySelector('.song-item-meta').textContent =
          (song.isCustom ? '导入曲目' : '难度 ' + diffStars) +
          ' · ' + song.bpm + ' BPM · ' + song.notes.length + ' 音符' +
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
      if (currentMode === 'practice') {
        waterfall.pause();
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
      $('quickRainbowBtn').classList.toggle('active', enabled);
      $('settingsRainbowBtn').classList.toggle('active', enabled);
      $('settingsRainbowBtn').textContent = enabled ? '已开启' : '已关闭';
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

    // Rainbow toggles
    $('quickRainbowBtn').addEventListener('click', () => syncRainbow(!prefs.rainbow));
    $('settingsRainbowBtn').addEventListener('click', () => syncRainbow(!prefs.rainbow));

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
    });

    $('playPauseBtn').addEventListener('click', () => {
      $('practiceResultOverlay').hidden = true;
      waterfall.togglePlay();
    });

    $('restartBtn').addEventListener('click', () => {
      $('practiceResultOverlay').hidden = true;
      waterfall.reset();
      waterfall.play();
    });

    $('resultReplayBtn').addEventListener('click', () => {
      $('practiceResultOverlay').hidden = true;
      waterfall.reset();
      waterfall.play();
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

    // Portrait hint
    let portraitDismissed = false;
    function checkOrientation() {
      const isNarrowPortrait = window.innerHeight > window.innerWidth && window.innerWidth < 700;
      $('portraitBanner').hidden = portraitDismissed || !isNarrowPortrait;
    }

    $('dismissPortraitBtn').addEventListener('click', () => {
      portraitDismissed = true;
      $('portraitBanner').hidden = true;
    });
    window.addEventListener('resize', checkOrientation);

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
    handleRangeChange(keyboard.getRangeInfo());
    refreshStatsUi();
    checkOrientation();

    // Register Service Worker for offline PWA caching (when served via HTTPS or localhost)
    if (
      'serviceWorker' in navigator &&
      (window.location.protocol === 'https:' ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1')
    ) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  });
})(window);
