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

      this.quizType = 'visual'; // 'visual' | 'staff' | 'ear'
      this.active = false;
      this.targetMidi = null;
      this.streak = 0;
      this.score = 0;
      this.nextTimer = null;
    }

    setType(type) {
      this.quizType = type === 'ear' ? 'ear' : type === 'staff' ? 'staff' : 'visual';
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

      // In visual mode, accept any octave matching the same pitch class.
      // In staff & ear modes, match exact pitch so kids learn exact staff positions (e.g. C4 vs C5).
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
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.NoteQuiz = NoteQuiz;
})(window);
