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
      }, callbacks || {});

      this.quizType = 'visual'; // 'visual' | 'ear'
      this.active = false;
      this.targetMidi = null;
      this.streak = 0;
      this.score = 0;
      this.nextTimer = null;
    }

    setType(type) {
      this.quizType = type === 'ear' ? 'ear' : 'visual';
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
      if (this.nextTimer) {
        window.clearTimeout(this.nextTimer);
        this.nextTimer = null;
      }
    }

    nextQuestion() {
      if (this.nextTimer) {
        window.clearTimeout(this.nextTimer);
        this.nextTimer = null;
      }

      const range = this.keyboard.getRangeInfo();
      // Pick from visible white keys (keep it approachable for kids!)
      const candidates = [];
      for (let m = range.startMidi; m <= range.endMidi; m++) {
        if (!MT.isBlackKey(m)) {
          candidates.push(m);
        }
      }
      if (candidates.length === 0) return;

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
        window.setTimeout(() => {
          if (this.active && this.targetMidi === chosen) {
            this.replaySound();
          }
        }, 180);
      }
    }

    replaySound() {
      if (this.targetMidi !== null) {
        this.audio.playShortNote(this.targetMidi, 0.75, 0.85);
      }
    }

    handleUserNoteOn(midi) {
      if (!this.active || this.targetMidi === null || this.nextTimer) return;

      // In visual mode, accept any octave matching the same pitch class (so kids aren't penalized for pressing C5 instead of C4 when prompt says "Do")
      // In ear mode, match exact pitch (or same pitch class if 8-key)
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

        const msg = earnedStar
          ? '太棒了！再得 1 颗小星星 ★'
          : this.streak >= 3
            ? '连续答对 ' + this.streak + ' 题，继续保持！'
            : '答对啦！';

        this.cb.onFeedback({
          correct: true,
          message: msg,
          streak: this.streak,
          score: this.score,
        });

        this.nextTimer = window.setTimeout(() => {
          this.nextTimer = null;
          if (this.active) this.nextQuestion();
        }, 800);
      } else {
        this.streak = 0;
        this.keyboard.flashWrong(midi);
        const pressed = MT.describeNote(midi);
        this.cb.onFeedback({
          correct: false,
          message: '刚才按的是 ' + pressed.solfege + '（' + pressed.jianpu + '），再试一次～',
          streak: this.streak,
          score: this.score,
        });
      }
    }
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.NoteQuiz = NoteQuiz;
})(window);
