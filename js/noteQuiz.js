(function (global) {
  'use strict';

  const MT = global.PianoApp.MusicTheory;

  class NoteQuiz {
    constructor(pianoKeyboard, audioEngine, callbacks) {
      this.keyboard = pianoKeyboard;
      this.audio = audioEngine;
      this.cb = Object.assign({
        onQuestionChange: function () {},
        onFeedback: function () {},
        onStarEarned: function () {},
        onMelodyState: function () {},
      }, callbacks || {});

      this.quizType = 'visual'; // 'visual' | 'staff' | 'ear' | 'melody'
      this.active = false;
      this.targetMidi = null;
      this.streak = 0;
      this.score = 0;
      this.nextTimer = null;

      // Melody Echo ('melody') state
      this.melodyNotes = [];
      this.melodyStep = 0;
      this.melodyLength = 3;
      this.melodyWinsAtLen = 0;
      this.melodyMisses = 0;
      this.isPlayingPrompt = false;
      this._playTimers = [];
    }

    setType(type) {
      if (type === 'ear' || type === 'staff' || type === 'melody') {
        this.quizType = type;
      } else {
        this.quizType = 'visual';
      }
      if (this.active) {
        this.nextQuestion();
      }
    }

    start() {
      this.active = true;
      this.nextQuestion();
    }

    stop() {
      this.active = false;
      this._clearTimers();
      this.isPlayingPrompt = false;
    }

    _clearTimers() {
      if (this.nextTimer) {
        window.clearTimeout(this.nextTimer);
        this.nextTimer = null;
      }
      if (this._playTimers.length > 0) {
        this._playTimers.forEach((id) => window.clearTimeout(id));
        this._playTimers = [];
      }
    }

    _getVisibleWhiteKeys() {
      const range = this.keyboard.getRangeInfo();
      const candidates = [];
      for (let m = range.startMidi; m <= range.endMidi; m++) {
        if (!MT.isBlackKey(m)) {
          candidates.push(m);
        }
      }
      return candidates;
    }

    _generateMelody(whiteKeys, length) {
      // Prefer a comfortable 1-octave window around C4..C5 so melodies sound natural & singable
      let pool = whiteKeys.filter((m) => m >= 60 && m <= 72);
      if (pool.length < 5) {
        pool = whiteKeys.slice(0, Math.min(8, whiteKeys.length));
      }
      if (pool.length === 0) return [];

      // Choose a strong tonal starting anchor (C, E, or G when available)
      const anchors = pool.filter((m) => {
        const pc = MT.getPitchClass(m);
        return pc === 0 || pc === 4 || pc === 7;
      });
      const startPool = anchors.length > 0 ? anchors : pool;
      let curIdx = pool.indexOf(startPool[Math.floor(Math.random() * startPool.length)]);
      if (curIdx < 0) curIdx = 0;

      const seq = [pool[curIdx]];
      const stepChoices = [-2, -1, -1, 1, 1, 2];

      for (let i = 1; i < length; i++) {
        let nextIdx = curIdx;
        for (let tries = 0; tries < 8; tries++) {
          const delta = stepChoices[Math.floor(Math.random() * stepChoices.length)];
          const cand = curIdx + delta;
          if (cand >= 0 && cand < pool.length && cand !== curIdx) {
            nextIdx = cand;
            break;
          }
        }
        curIdx = nextIdx;
        seq.push(pool[curIdx]);
      }
      return seq;
    }

    _emitMelodyState(extra) {
      this.cb.onMelodyState(Object.assign({
        notes: this.melodyNotes,
        step: this.melodyStep,
        length: this.melodyNotes.length,
        level: this.melodyLength - 2, // length 3 -> level 1, length 6 -> level 4
        isPlayingPrompt: this.isPlayingPrompt,
        playingIndex: -1,
        wrongIndex: -1,
      }, extra || {}));
    }

    nextQuestion() {
      this._clearTimers();
      this.isPlayingPrompt = false;

      const candidates = this._getVisibleWhiteKeys();
      if (candidates.length === 0) return;

      if (this.quizType === 'melody') {
        this.targetMidi = null;
        this.melodyNotes = this._generateMelody(candidates, this.melodyLength);
        this.melodyStep = 0;
        this.melodyMisses = 0;

        const firstInfo = MT.describeNote(this.melodyNotes[0]);
        this.cb.onQuestionChange({
          type: 'melody',
          notes: this.melodyNotes,
          firstInfo: firstInfo,
          length: this.melodyNotes.length,
          level: this.melodyLength - 2,
          streak: this.streak,
          score: this.score,
        });
        this._emitMelodyState();

        const startTid = window.setTimeout(() => {
          if (this.active && this.quizType === 'melody') {
            this.replaySound();
          }
        }, 260);
        this._playTimers.push(startTid);
        return;
      }

      let chosen = candidates[Math.floor(Math.random() * candidates.length)];
      if (candidates.length > 1 && chosen === this.targetMidi) {
        chosen = candidates[(candidates.indexOf(chosen) + 1) % candidates.length];
      }
      this.targetMidi = chosen;

      const info = MT.describeNote(chosen);
      this.cb.onQuestionChange({
        type: this.quizType,
        midi: chosen,
        info: info,
        streak: this.streak,
        score: this.score,
      });

      if (this.quizType === 'ear') {
        const earTid = window.setTimeout(() => {
          if (this.active && this.targetMidi === chosen) {
            this.replaySound();
          }
        }, 180);
        this._playTimers.push(earTid);
      }
    }

    replaySound() {
      if (this.quizType === 'melody') {
        if (this.melodyNotes.length === 0) return;
        // Cancel any ongoing prompt playback cleanly
        if (this._playTimers.length > 0) {
          this._playTimers.forEach((id) => window.clearTimeout(id));
          this._playTimers = [];
        }
        this.isPlayingPrompt = true;
        const stepMs = 540;

        this.melodyNotes.forEach((m, idx) => {
          const tid = window.setTimeout(() => {
            if (!this.active || this.quizType !== 'melody') return;
            this.audio.playShortNote(m, 0.44, 0.85);
            this._emitMelodyState({ playingIndex: idx });
          }, idx * stepMs);
          this._playTimers.push(tid);
        });

        const doneTid = window.setTimeout(() => {
          if (!this.active || this.quizType !== 'melody') return;
          this.isPlayingPrompt = false;
          this._playTimers = [];
          this._emitMelodyState({ playingIndex: -1 });
        }, this.melodyNotes.length * stepMs + 120);
        this._playTimers.push(doneTid);
        return;
      }

      if (this.targetMidi !== null) {
        this.audio.playShortNote(this.targetMidi, 0.75, 0.85);
      }
    }

    handleUserNoteOn(midi) {
      if (!this.active || this.nextTimer) return;

      if (this.quizType === 'melody') {
        this._handleMelodyInput(midi);
        return;
      }

      if (this.targetMidi === null) return;

      // In visual mode, accept any octave matching the same pitch class.
      // In staff & ear modes, match exact pitch so kids learn exact positions (e.g. C4 vs C5).
      const isCorrect =
        this.quizType === 'visual'
          ? MT.getPitchClass(midi) === MT.getPitchClass(this.targetMidi)
          : midi === this.targetMidi;

      if (isCorrect) {
        this.streak++;
        this.score++;
        const earnedStar = this.score % 5 === 0;
        if (earnedStar) {
          this.cb.onStarEarned(1);
        }

        const targetInfo = MT.describeNote(this.targetMidi);
        const msg = earnedStar
          ? '太棒了！再得 1 颗小星星 ★'
          : this.quizType === 'staff'
            ? '答对啦！这是 ' + targetInfo.solfege + '（' + targetInfo.name + '）'
            : this.streak >= 3
              ? '连续答对 ' + this.streak + ' 题，继续保持！'
              : '答对啦！';

        this.cb.onFeedback({
          correct: true,
          type: this.quizType,
          targetMidi: this.targetMidi,
          message: msg,
          streak: this.streak,
          score: this.score,
        });

        this.nextTimer = window.setTimeout(() => {
          this.nextTimer = null;
          if (this.active) this.nextQuestion();
        }, 850);
      } else {
        this.streak = 0;
        this.keyboard.flashWrong(midi);
        const pressed = MT.describeNote(midi);
        let msg = '刚才按的是 ' + pressed.solfege + '（' + pressed.jianpu + '），再试一次～';
        if (this.quizType === 'staff') {
          if (MT.getPitchClass(midi) === MT.getPitchClass(this.targetMidi)) {
            msg =
              midi > this.targetMidi
                ? '音名对了（' + pressed.solfege + '），但偏高啦，试试更低一点的 ' + pressed.solfege + '～'
                : '音名对了（' + pressed.solfege + '），但偏低啦，试试更高一点的 ' + pressed.solfege + '～';
          } else {
            msg = '刚才按的是 ' + pressed.solfege + '（' + pressed.name + '），再看看五线谱位置～';
          }
        }
        this.cb.onFeedback({
          correct: false,
          type: this.quizType,
          targetMidi: this.targetMidi,
          wrongMidi: midi,
          message: msg,
          streak: this.streak,
          score: this.score,
        });
      }
    }

    _handleMelodyInput(midi) {
      if (this.isPlayingPrompt || this.melodyNotes.length === 0) return;

      const expected = this.melodyNotes[this.melodyStep];
      const range = this.keyboard.getRangeInfo();
      const isCorrect =
        range.keySize === 8
          ? MT.getPitchClass(midi) === MT.getPitchClass(expected)
          : midi === expected;

      if (isCorrect) {
        this.melodyStep++;
        this._emitMelodyState();

        if (this.melodyStep >= this.melodyNotes.length) {
          this.streak++;
          this.score++;
          this.melodyWinsAtLen++;
          this.melodyMisses = 0;

          let leveledUp = false;
          if (this.melodyWinsAtLen >= 2 && this.melodyLength < 6) {
            this.melodyLength++;
            this.melodyWinsAtLen = 0;
            leveledUp = true;
          }

          const earnedStar = leveledUp || this.score % 2 === 0;
          if (earnedStar) {
            this.cb.onStarEarned(1);
          }

          const msg = leveledUp
            ? '全对升级！下一关挑战 ' + this.melodyLength + ' 个音 ★'
            : earnedStar
              ? '旋律完全正确！获得 1 颗小星星 ★'
              : '旋律全对！真厉害！';

          this.cb.onFeedback({
            correct: true,
            type: 'melody',
            message: msg,
            streak: this.streak,
            score: this.score,
          });

          this.nextTimer = window.setTimeout(() => {
            this.nextTimer = null;
            if (this.active && this.quizType === 'melody') {
              this.nextQuestion();
            }
          }, 1150);
        } else {
          this.cb.onFeedback({
            correct: true,
            type: 'melody',
            message: '对了（' + this.melodyStep + ' / ' + this.melodyNotes.length + '），继续按下一个～',
            streak: this.streak,
            score: this.score,
          });
        }
      } else {
        this.streak = 0;
        this.melodyMisses++;
        this.keyboard.flashWrong(midi);

        const failedIdx = this.melodyStep;
        this.melodyStep = 0;
        this._emitMelodyState({ wrongIndex: failedIdx });

        let msg;
        if (failedIdx === 0) {
          const anchor = MT.describeNote(this.melodyNotes[0]);
          msg = '第一个音从 ' + anchor.solfege + '（' + anchor.name + '）开始哦～';
        } else if (midi > expected) {
          msg = '第 ' + (failedIdx + 1) + ' 个音偏高了一点，从起点再试一次吧（可点「再听一遍」）';
        } else {
          msg = '第 ' + (failedIdx + 1) + ' 个音偏低了一点，从起点再试一次吧（可点「再听一遍」）';
        }

        if (this.melodyMisses >= 3 && this.melodyLength > 3) {
          this.melodyLength--;
          this.melodyWinsAtLen = 0;
        }

        this.cb.onFeedback({
          correct: false,
          type: 'melody',
          message: msg,
          streak: this.streak,
          score: this.score,
        });
      }
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.NoteQuiz = NoteQuiz;
})(window);
