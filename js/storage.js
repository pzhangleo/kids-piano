(function (global) {
  'use strict';

  const PREFS_KEY = 'kids_piano_prefs_v1';
  const STATS_KEY = 'kids_piano_stats_v1';
  const CUSTOM_SONGS_KEY = 'kids_piano_custom_songs_v1';
  const RECORDINGS_KEY = 'kids_piano_recordings_v1';

  const DEFAULT_PREFS = {
    keySize: 15,
    baseOctave: 4,
    labelMode: 'solfege',
    rainbow: true,
    timbre: 'piano',
    volume: 0.85,
    sustain: false,
    lockLandscape: true,
    showStaff: true,
  };

  function getTodayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function safeRead(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function safeWrite(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadPrefs() {
    const saved = safeRead(PREFS_KEY, {});
    return Object.assign({}, DEFAULT_PREFS, saved);
  }

  function savePrefs(prefs) {
    safeWrite(PREFS_KEY, prefs);
  }

  function loadStats() {
    const stats = safeRead(STATS_KEY, null);
    if (stats && typeof stats === 'object') {
      stats.dailySeconds = stats.dailySeconds || {};
      stats.songStars = stats.songStars || {};
      stats.quizStars = stats.quizStars || 0;
      return stats;
    }
    return {
      dailySeconds: {},
      songStars: {},
      quizStars: 0,
    };
  }

  function saveStats(stats) {
    safeWrite(STATS_KEY, stats);
  }

  function addPracticeSeconds(seconds) {
    const stats = loadStats();
    const today = getTodayKey();
    stats.dailySeconds[today] = (stats.dailySeconds[today] || 0) + seconds;
    saveStats(stats);
    return stats;
  }

  function recordSongStars(songId, stars) {
    const stats = loadStats();
    const prev = stats.songStars[songId] || 0;
    if (stars > prev) {
      stats.songStars[songId] = stars;
      saveStats(stats);
    }
    return stats;
  }

  function addQuizStar(count) {
    const stats = loadStats();
    stats.quizStars = (stats.quizStars || 0) + (count || 1);
    saveStats(stats);
    return stats;
  }

  function getSummary(stats) {
    const s = stats || loadStats();
    const today = getTodayKey();
    const todayMin = Math.round((s.dailySeconds[today] || 0) / 60);
    const daysCount = Object.keys(s.dailySeconds).filter((k) => s.dailySeconds[k] >= 15).length;
    const songStarValues = Object.values(s.songStars);
    const songStarsTotal = songStarValues.reduce((acc, v) => acc + v, 0);
    const completedSongs = songStarValues.filter((v) => v > 0).length;
    return {
      todayMin,
      daysCount,
      totalStars: songStarsTotal + (s.quizStars || 0),
      completedSongs,
    };
  }

  function loadCustomSongs() {
    const list = safeRead(CUSTOM_SONGS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveCustomSongs(list) {
    return safeWrite(CUSTOM_SONGS_KEY, list);
  }

  function addCustomSong(song) {
    const list = loadCustomSongs();
    list.unshift(song);
    // Keep up to 20 custom songs to stay comfortably within localStorage limits
    const trimmed = list.slice(0, 20);
    saveCustomSongs(trimmed);
    return trimmed;
  }

  function deleteCustomSong(songId) {
    const list = loadCustomSongs().filter((s) => s.id !== songId);
    saveCustomSongs(list);
    return list;
  }

  function loadRecordings() {
    const list = safeRead(RECORDINGS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveRecordings(list) {
    return safeWrite(RECORDINGS_KEY, list);
  }

  function addRecording(rec) {
    const list = loadRecordings();
    list.unshift(rec);
    const trimmed = list.slice(0, 12);
    saveRecordings(trimmed);
    return trimmed;
  }

  function deleteRecording(recId) {
    const list = loadRecordings().filter((r) => r.id !== recId);
    saveRecordings(list);
    return list;
  }

  global.PianoApp = global.PianoApp || {};
  global.PianoApp.Storage = {
    loadPrefs,
    savePrefs,
    loadStats,
    addPracticeSeconds,
    recordSongStars,
    addQuizStar,
    getSummary,
    loadCustomSongs,
    addCustomSong,
    deleteCustomSong,
    loadRecordings,
    addRecording,
    deleteRecording,
  };
})(window);
