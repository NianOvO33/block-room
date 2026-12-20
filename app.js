/* BLOCK ROOM — interface controller, renderer, input, audio and local records. */
(function () {
  'use strict';

  const Core = window.TetrisCore;
  if (!Core) return;
  const { Engine, MODES, COLS, ROWS, BASE_SHAPES, COLORS } = Core;
  const $ = (id) => document.getElementById(id);
  const MODE_ORDER = ['marathon', 'sprint', 'time', 'zen', 'daily'];
  const META = {
    marathon: { name: '经典无尽', badge: '无尽', color: '#d7f766', ink: '#13190f' },
    sprint: { name: '40行竞速', badge: '竞速', color: '#ff8f76', ink: '#1e110d' },
    time: { name: '限时冲分', badge: '限时', color: '#7fdcff', ink: '#0d1d24' },
    zen: { name: '禅意模式', badge: '禅意', color: '#eee8d5', ink: '#172a22' },
    daily: { name: '每日挑战', badge: '每日', color: '#c0a8ff', ink: '#171125' }
  };
  const STORAGE_KEY = 'blockroom-state-v1';
  const DAILY_MS = 120000;
  const TIME_ATTACK_MS = 120000;
  const SPRINT_GOAL = 40;

  // ───────────────────────────── small utilities ─────────────────────────────
  function pad2(n) { return String(n).padStart(2, '0'); }
  function localDateKey(date) {
    const d = date || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function formatDateShort(key) {
    const parts = String(key || '').split('-');
    return parts.length === 3 ? Number(parts[1]) + '月' + Number(parts[2]) + '日' : '';
  }
  function formatDateTime(ts, dateKey) {
    const d = new Date(ts);
    if (!Number.isFinite(d.getTime())) return dateKey || '';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function formatNumber(value) {
    const n = Math.round(Number(value) || 0);
    return n.toLocaleString('en-US');
  }
  function formatClock(ms) {
    const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
  }
  function formatPrecise(ms) {
    const safe = Math.max(0, Math.round(Number(ms) || 0));
    const minutes = Math.floor(safe / 60000);
    const seconds = Math.floor((safe % 60000) / 1000);
    return pad2(minutes) + ':' + pad2(seconds) + '.' + pad2(Math.floor((safe % 1000) / 10));
  }
  function formatPlayTime(ms) {
    const value = Math.max(0, Number(ms) || 0);
    if (value < 60000) return Math.floor(value / 1000) + ' 秒';
    if (value < 3600000) return Math.floor(value / 60000) + ' 分钟';
    const hours = Math.floor(value / 3600000);
    const minutes = Math.floor((value % 3600000) / 60000);
    return minutes ? hours + ' 小时 ' + minutes + ' 分' : hours + ' 小时';
  }
  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ───────────────────────────── local state ─────────────────────────────
  function defaultState() {
    return {
      settings: { ghost: true, grid: true, sound: true, vibration: true },
      records: {
        marathon: { runs: 0, bestScore: 0, bestLines: 0, bestLevel: 1 },
        sprint: { runs: 0, completed: 0, bestMs: null, bestScore: 0 },
        time: { runs: 0, bestScore: 0, bestLines: 0 },
        zen: { runs: 0, bestLines: 0, bestScore: 0, maxCombo: 0 },
        daily: { date: '', runs: 0, todayRuns: 0, todayBest: 0, todayLines: 0, bestScore: 0, bestLines: 0 }
      },
      totals: { runs: 0, lines: 0, pieces: 0, playMs: 0 },
      history: []
    };
  }

  let storageOK = true;
  function loadState() {
    const fresh = defaultState();
    try {
      const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return fresh;
      if (raw.settings && typeof raw.settings === 'object') {
        Object.keys(fresh.settings).forEach((key) => {
          if (typeof raw.settings[key] === 'boolean') fresh.settings[key] = raw.settings[key];
        });
      }
      if (raw.records && typeof raw.records === 'object') {
        MODE_ORDER.forEach((mode) => {
          const source = raw.records[mode];
          if (!source || typeof source !== 'object') return;
          const target = fresh.records[mode];
          Object.keys(target).forEach((key) => {
            if (key === 'date') {
              if (typeof source.date === 'string') target.date = source.date;
            } else if (key === 'bestMs') {
              if (source.bestMs === null || (typeof source.bestMs === 'number' && Number.isFinite(source.bestMs) && source.bestMs >= 0)) target.bestMs = source.bestMs;
            } else if (typeof source[key] === 'number' && Number.isFinite(source[key]) && source[key] >= 0) {
              target[key] = Math.floor(source[key]);
            }
          });
        });
      }
      if (raw.totals && typeof raw.totals === 'object') {
        Object.keys(fresh.totals).forEach((key) => {
          if (typeof raw.totals[key] === 'number' && Number.isFinite(raw.totals[key]) && raw.totals[key] >= 0) fresh.totals[key] = raw.totals[key];
        });
      }
      if (Array.isArray(raw.history)) {
        fresh.history = raw.history.filter((entry) => entry && META[entry.mode] && Number.isFinite(entry.ts)).slice(0, 20).map((entry) => ({
          mode: entry.mode,
          score: Math.max(0, Math.floor(Number(entry.score) || 0)),
          lines: Math.max(0, Math.floor(Number(entry.lines) || 0)),
          level: Math.max(1, Math.floor(Number(entry.level) || 1)),
          elapsedMs: Math.max(0, Math.floor(Number(entry.elapsedMs) || 0)),
          pieces: Math.max(0, Math.floor(Number(entry.pieces) || 0)),
          maxCombo: Math.max(0, Math.floor(Number(entry.maxCombo) || 0)),
          reason: typeof entry.reason === 'string' ? entry.reason : 'topout',
          ts: entry.ts,
          dateKey: typeof entry.dateKey === 'string' ? entry.dateKey : '',
          newRecord: !!entry.newRecord
        }));
      }
    } catch (err) {
      storageOK = false;
    }
    return fresh;
  }

  let state = loadState();
  function saveState() {
    if (!storageOK) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      storageOK = false;
    }
  }
  function ensureDailyCurrent(dateKey) {
    const today = dateKey || localDateKey(new Date());
    const daily = state.records.daily;
    if (daily.date !== today) {
      daily.date = today;
      daily.todayRuns = 0;
      daily.todayBest = 0;
      daily.todayLines = 0;
      saveState();
      return true;
    }
    return false;
  }
  function bestLabel(mode) {
    const r = state.records[mode];
    if (mode === 'marathon') return r.runs > 0 ? formatNumber(r.bestScore) + ' 分' : '—';
    if (mode === 'sprint') return r.bestMs === null ? '—' : formatPrecise(r.bestMs);
    if (mode === 'time') return r.runs > 0 ? formatNumber(r.bestScore) + ' 分' : '—';
    if (mode === 'zen') return r.runs > 0 ? r.bestLines + ' 行' : '—';
    ensureDailyCurrent();
    return state.records.daily.todayRuns > 0 ? formatNumber(state.records.daily.todayBest) + ' 分' : '—';
  }
  function recordResult(summary) {
    const mode = summary.mode;
    const r = state.records[mode];
    const now = new Date();
    const nowMs = now.getTime();
    const dateKey = localDateKey(now);
    let newRecord = false;
    let previous = null;
    let previousRaw = null;

    if (mode === 'marathon') {
      previousRaw = r.runs > 0 ? r.bestScore : null;
      previous = previousRaw === null ? null : formatNumber(previousRaw) + ' 分';
      newRecord = summary.score > r.bestScore;
      if (newRecord) r.bestScore = summary.score;
      r.bestLines = Math.max(r.bestLines, summary.lines);
      r.bestLevel = Math.max(r.bestLevel, summary.level);
      r.runs++;
    } else if (mode === 'sprint') {
      previousRaw = r.bestMs;
      previous = previousRaw === null ? null : formatPrecise(previousRaw);
      r.runs++;
      if (summary.reason === 'goal') {
        r.completed++;
        if (r.bestMs === null || summary.elapsedMs < r.bestMs) {
          r.bestMs = summary.elapsedMs;
          newRecord = true;
        }
      }
      r.bestScore = Math.max(r.bestScore, summary.score);
    } else if (mode === 'time') {
      previousRaw = r.runs > 0 ? r.bestScore : null;
      previous = previousRaw === null ? null : formatNumber(previousRaw) + ' 分';
      newRecord = summary.score > r.bestScore;
      if (newRecord) r.bestScore = summary.score;
      r.bestLines = Math.max(r.bestLines, summary.lines);
      r.runs++;
    } else if (mode === 'zen') {
      previousRaw = r.runs > 0 ? r.bestLines : null;
      previous = previousRaw === null ? null : previousRaw + ' 行';
      newRecord = summary.lines > r.bestLines;
      if (newRecord) r.bestLines = summary.lines;
      r.bestScore = Math.max(r.bestScore, summary.score);
      r.maxCombo = Math.max(r.maxCombo, summary.maxCombo);
      r.runs++;
    } else if (mode === 'daily') {
      ensureDailyCurrent(dateKey);
      previousRaw = r.todayRuns > 0 ? r.todayBest : null;
      previous = previousRaw === null ? null : formatNumber(previousRaw) + ' 分';
      newRecord = summary.score > r.todayBest;
      if (newRecord) r.todayBest = summary.score;
      r.todayLines = Math.max(r.todayLines, summary.lines);
      r.todayRuns++;
      r.runs++;
      r.bestScore = Math.max(r.bestScore, summary.score);
      r.bestLines = Math.max(r.bestLines, summary.lines);
    }

    state.totals.runs++;
    state.totals.lines += summary.lines;
    state.totals.pieces += summary.pieces;
    state.totals.playMs += summary.elapsedMs;
    state.history.unshift({
      mode, score: summary.score, lines: summary.lines, level: summary.level,
      elapsedMs: summary.elapsedMs, pieces: summary.pieces, maxCombo: summary.maxCombo,
      reason: summary.reason, ts: nowMs, dateKey, newRecord
    });
    state.history = state.history.slice(0, 20);
    saveState();
    renderHome();
    return { newRecord, previous, previousRaw };
  }

  // ───────────────────────────── element references ─────────────────────────────
  const homeView = $('homeView');
  const gameView = $('gameView');
  const heroBoard = $('heroBoard');
  const calMonth = $('calMonth');
  const calDay = $('calDay');
  const recordTotalRuns = $('recordTotalRuns');
  const recordTotalLines = $('recordTotalLines');
  const recordTotalPieces = $('recordTotalPieces');
  const recordTotalTime = $('recordTotalTime');
  const recordModesEl = $('recordModes');
  const recentWrap = $('recentWrap');
  const recentList = $('recentList');
  const clearRecordsBtn = $('clearRecordsBtn');
  const guideModal = $('guideModal');
  const settingsModal = $('settingsModal');
  const confirmModal = $('confirmModal');
  const resultModal = $('resultModal');
  const confirmCancel = $('confirmCancel');
  const confirmClear = $('confirmClear');
  const setGhost = $('setGhost');
  const setGrid = $('setGrid');
  const setSound = $('setSound');
  const setVibration = $('setVibration');
  const toastEl = $('toast');
  const gameTopBack = $('gameTopBack');
  const gameModeName = $('gameModeName');
  const pauseBtn = $('pauseBtn');
  const pauseIcon = $('pauseIcon');
  const playIcon = $('playIcon');
  const boardFrame = $('boardFrame');
  const boardCanvas = $('boardCanvas');
  const holdBtn = $('holdBtn');
  const holdCanvas = $('holdCanvas');
  const holdState = $('holdState');
  const nextCanvas = $('nextCanvas');
  const gameBest = $('gameBest');
  const gameOverlay = $('gameOverlay');
  const ovKicker = $('ovKicker');
  const ovTitle = $('ovTitle');
  const ovText = $('ovText');
  const ovPrimary = $('ovPrimary');
  const ovRestart = $('ovRestart');
  const ovExit = $('ovExit');
  const calloutEl = $('callout');
  const hudObjectiveLabel = $('hudObjectiveLabel');
  const hudObjectiveValue = $('hudObjectiveValue');
  const hudProgress = $('hudProgress');
  const progressFill = $('progressFill');
  const hudTimerLabel = $('hudTimerLabel');
  const hudTimerCell = hudTimerLabel.parentElement;
  const resultKicker = $('resultKicker');
  const resultTitle = $('resultTitle');
  const resultMode = $('resultMode');
  const resultMetricLabel = $('resultMetricLabel');
  const resultMetric = $('resultMetric');
  const resultBadge = $('resultBadge');
  const resultStats = $('resultStats');
  const resultNote = $('resultNote');
  const resultAgain = $('resultAgain');
  const resultHome = $('resultHome');
  const pad = $('pad');
  const hudEls = {};
  document.querySelectorAll('[data-hud]').forEach((node) => {
    const key = node.dataset.hud;
    (hudEls[key] = hudEls[key] || []).push(node);
  });

  let view = 'home';
  let engine = null;
  let activeMode = null;
  let rafId = 0;
  let lastFrame = 0;
  let lastNotifiedLevel = 1;
  let lastTimerUrgent = null;
  let lastProgressPercent = null;
  let lastHoldUsed = null;
  let lastHoldType = undefined;
  let lastHoldStateText = '';
  let particles = [];
  let calloutTimeout = 0;
  let toastTimeout = 0;
  let shakeTimeout = 0;
  let modalReturnFocus = null;
  let gesture = null;
  let holdDelay = 0;
  let holdInterval = 0;

  // ───────────────────────────── toast & feedback ─────────────────────────────
  function showToast(message, duration) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    window.clearTimeout(toastTimeout);
    toastTimeout = window.setTimeout(() => toastEl.classList.remove('is-visible'), duration || 2300);
  }
  function showCallout(text, big) {
    if (!calloutEl) return;
    calloutEl.textContent = String(text || '').replace('PERFECT CLEAR', '完美清除');
    calloutEl.classList.remove('is-visible', 'is-big');
    void calloutEl.offsetWidth;
    if (big) calloutEl.classList.add('is-big');
    calloutEl.classList.add('is-visible');
    window.clearTimeout(calloutTimeout);
    calloutTimeout = window.setTimeout(() => calloutEl.classList.remove('is-visible'), 1080);
  }
  function triggerShake(big) {
    if (prefersReducedMotion() || !boardFrame) return;
    boardFrame.classList.remove('is-shaking');
    void boardFrame.offsetWidth;
    boardFrame.classList.add('is-shaking');
    window.clearTimeout(shakeTimeout);
    shakeTimeout = window.setTimeout(() => boardFrame.classList.remove('is-shaking'), big ? 280 : 240);
  }

  // ───────────────────────────── lightweight Web Audio synth ─────────────────────────────
  let audioCtx = null;
  let lastSoftTone = 0;
  function ensureAudio() {
    if (!state.settings.sound) return null;
    if (!audioCtx) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return null;
      try { audioCtx = new Context(); } catch (err) { return null; }
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function tone(freq, duration, type, gain, delay, slideTo) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const when = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, when);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), when + duration);
      amp.gain.setValueAtTime(0.0001, when);
      amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain || 0.03), when + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.0001, when + duration);
      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + duration + 0.035);
    } catch (err) { /* audio is an enhancement; gameplay continues */ }
  }
  function playSequence(notes, step, duration, type, gain) {
    notes.forEach((freq, i) => tone(freq, duration, type || 'triangle', gain || 0.03, i * step));
  }
  function playSfx(name, data) {
    if (!state.settings.sound) return;
    switch (name) {
      case 'move': tone(185, 0.028, 'square', 0.014); break;
      case 'rotate': tone(310, 0.055, 'triangle', 0.026, 0, 430); break;
      case 'soft': {
        const now = performance.now();
        if (now - lastSoftTone < 38) return;
        lastSoftTone = now;
        tone(150, 0.025, 'sine', 0.018);
        break;
      }
      case 'hardDrop': tone(140, 0.08, 'triangle', 0.042, 0, 62); break;
      case 'lock': tone(158, 0.04, 'sine', 0.022); break;
      case 'hold': tone(255, 0.075, 'sine', 0.028, 0, 390); break;
      case 'deny': tone(132, 0.075, 'square', 0.015); break;
      case 'pause': tone(330, 0.06, 'sine', 0.024, 0, 260); break;
      case 'resume': tone(300, 0.06, 'sine', 0.024, 0, 410); break;
      case 'click': tone(520, 0.028, 'sine', 0.016); break;
      case 'start': playSequence([392, 523.25, 659.25], 0.065, 0.11, 'triangle', 0.032); break;
      case 'levelup': playSequence([523.25, 659.25, 783.99, 1046.5], 0.065, 0.13, 'triangle', 0.03); break;
      case 'clear': {
        const lines = data && data.lines || 0;
        const special = data && (data.tspin || data.perfect);
        if (lines >= 4 || special) playSequence([523.25, 659.25, 783.99, 1046.5, 1318.5], 0.045, 0.16, 'triangle', 0.038);
        else if (lines >= 2) playSequence([523.25, 659.25, 783.99], 0.048, 0.11, 'triangle', 0.033);
        else playSequence([523.25, 659.25], 0.047, 0.1, 'triangle', 0.03);
        break;
      }
      case 'rescue': playSequence([659.25, 783.99, 987.77], 0.085, 0.2, 'sine', 0.028); break;
      case 'goal': playSequence([523.25, 659.25, 783.99, 1046.5, 1318.5], 0.08, 0.2, 'triangle', 0.036); break;
      case 'gameover': playSequence([392, 329.63, 261.63, 196], 0.105, 0.22, 'sine', 0.034); break;
    }
  }
  function vibrate(pattern) {
    if (!state.settings.vibration || typeof navigator.vibrate !== 'function') return;
    try { navigator.vibrate(pattern); } catch (err) { /* optional hardware feedback */ }
  }

  // ───────────────────────────── settings ─────────────────────────────
  function applySettingsUI() {
    setGhost.checked = state.settings.ghost;
    setGrid.checked = state.settings.grid;
    setSound.checked = state.settings.sound;
    setVibration.checked = state.settings.vibration;
    document.documentElement.classList.toggle('is-muted', !state.settings.sound);
    document.querySelectorAll('[data-action="toggle-sound"]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(state.settings.sound));
      btn.setAttribute('aria-label', state.settings.sound ? '关闭音效' : '开启音效');
    });
    if (confirmModal && !confirmModal.hidden) confirmClear.focus();
  }
  function toggleSound() {
    state.settings.sound = !state.settings.sound;
    saveState();
    applySettingsUI();
    if (state.settings.sound) {
      ensureAudio();
      playSfx('click');
      showToast('音效已开启');
    } else {
      showToast('音效已关闭');
    }
  }
  setGhost.addEventListener('change', () => { state.settings.ghost = setGhost.checked; saveState(); renderSurfaces(performance.now()); });
  setGrid.addEventListener('change', () => { state.settings.grid = setGrid.checked; saveState(); renderSurfaces(performance.now()); });
  setSound.addEventListener('change', () => {
    state.settings.sound = setSound.checked;
    saveState();
    applySettingsUI();
    if (state.settings.sound) { ensureAudio(); playSfx('click'); }
  });
  setVibration.addEventListener('change', () => {
    state.settings.vibration = setVibration.checked;
    saveState();
    applySettingsUI();
    if (state.settings.vibration) vibrate([10]);
  });

  // ───────────────────────────── home rendering ─────────────────────────────
  function renderHome() {
    ensureDailyCurrent();
    const now = new Date();
    calMonth.textContent = (now.getMonth() + 1) + '月';
    calDay.textContent = String(now.getDate());
    document.querySelectorAll('[data-best]').forEach((node) => { node.textContent = bestLabel(node.dataset.best); });
    recordTotalRuns.textContent = formatNumber(state.totals.runs);
    recordTotalLines.textContent = formatNumber(state.totals.lines);
    recordTotalPieces.textContent = formatNumber(state.totals.pieces);
    recordTotalTime.textContent = formatPlayTime(state.totals.playMs);

    recordModesEl.textContent = '';
    const subtitles = {
      marathon: state.records.marathon.runs ? state.records.marathon.bestLines + ' 行 · 最高 ' + state.records.marathon.bestLevel + ' 级 · ' + state.records.marathon.runs + ' 局' : '还没有完赛记录',
      sprint: state.records.sprint.completed ? '已完赛 ' + state.records.sprint.completed + ' 次 · 共 ' + state.records.sprint.runs + ' 局' : (state.records.sprint.runs ? '共尝试 ' + state.records.sprint.runs + ' 局，等待首次冲线' : '还没有完赛记录'),
      time: state.records.time.runs ? '单局最多 ' + state.records.time.bestLines + ' 行 · ' + state.records.time.runs + ' 局' : '还没有完赛记录',
      zen: state.records.zen.runs ? '最长连击 ' + state.records.zen.maxCombo + ' 次 · ' + state.records.zen.runs + ' 次静心' : '还没有静心记录',
      daily: state.records.daily.todayRuns ? '今日 ' + state.records.daily.todayRuns + ' 局 · 历史最佳 ' + formatNumber(state.records.daily.bestScore) + ' 分' : '今天还没挑战 · 历史最佳 ' + formatNumber(state.records.daily.bestScore) + ' 分'
    };
    MODE_ORDER.forEach((mode) => {
      const row = makeEl('div', 'record-row');
      const swatch = makeEl('span', 'record-swatch');
      swatch.style.background = META[mode].color;
      const name = makeEl('div', 'record-name');
      name.appendChild(makeEl('strong', '', META[mode].name));
      name.appendChild(makeEl('small', '', subtitles[mode]));
      const value = makeEl('span', 'record-val', bestLabel(mode));
      row.append(swatch, name, value);
      recordModesEl.appendChild(row);
    });

    recentList.textContent = '';
    if (!state.history.length) {
      const empty = makeEl('div', 'empty-runs');
      const tiles = makeEl('div', 'mini-tiles');
      for (let i = 0; i < 4; i++) tiles.appendChild(makeEl('i'));
      empty.appendChild(tiles);
      empty.appendChild(makeEl('span', '', '这里还空着，先去落下一块吧。'));
      empty.appendChild(makeEl('small', '', '完成一局后，成绩会出现在这里'));
      recentWrap.textContent = '';
      recentWrap.appendChild(empty);
      return;
    }
    if (!recentWrap.contains(recentList)) {
      recentWrap.textContent = '';
      recentWrap.appendChild(recentList);
    }
    state.history.slice(0, 8).forEach((entry) => {
      const meta = META[entry.mode];
      const li = makeEl('li', 'recent-row');
      const badge = makeEl('span', 'recent-badge', meta.badge);
      badge.style.color = meta.ink;
      badge.style.background = meta.color;
      const main = makeEl('div', 'recent-main');
      let headline;
      if (entry.mode === 'sprint') {
        headline = entry.reason === 'goal' ? '40行竞速 · ' + formatPrecise(entry.elapsedMs) : '40行竞速 · 完成 ' + entry.lines + ' 行';
      } else {
        headline = meta.name + ' · ' + formatNumber(entry.score) + ' 分';
      }
      const reasonText = { goal: '冲线成功', time: '时间到', topout: '方块封顶', ended: '主动结束' }[entry.reason] || '完成';
      main.appendChild(makeEl('strong', '', headline));
      main.appendChild(makeEl('small', '', formatDateTime(entry.ts, entry.dateKey) + ' · ' + entry.lines + ' 行 · ' + reasonText + (entry.newRecord ? ' · 新纪录' : '')));
      const points = makeEl('span', 'recent-points', formatNumber(entry.score) + ' 分');
      li.append(badge, main, points);
      recentList.appendChild(li);
    });
  }

  // ───────────────────────────── canvas renderer ─────────────────────────────
  function hexToRgba(hex, alpha) {
    const value = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((value >> 16) & 255) + ',' + ((value >> 8) & 255) + ',' + (value & 255) + ',' + alpha + ')';
  }
  function roundedPath(ctx, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawBlock(ctx, px, py, size, type, mode) {
    const color = COLORS[type];
    if (!color) return;
    const pad = Math.max(0.55, size * 0.06);
    const w = size - pad * 2;
    const radius = size * 0.2;
    if (mode === 'ghost') {
      roundedPath(ctx, px + pad, py + pad, w, w, radius);
      ctx.fillStyle = hexToRgba(color.main, 0.08);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(color.light, 0.68);
      ctx.lineWidth = Math.max(1.1, size * 0.075);
      ctx.stroke();
      return;
    }
    const gradient = ctx.createLinearGradient(px + pad, py + pad, px + pad + w * 0.83, py + pad + w);
    gradient.addColorStop(0, color.light);
    gradient.addColorStop(0.38, color.main);
    gradient.addColorStop(1, color.dark);
    roundedPath(ctx, px + pad, py + pad, w, w, radius);
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.25)';
    ctx.lineWidth = Math.max(0.7, size * 0.038);
    ctx.stroke();
    roundedPath(ctx, px + pad + w * 0.13, py + pad + w * 0.095, w * 0.74, w * 0.19, Math.max(0.8, size * 0.065));
    ctx.fillStyle = 'rgba(255,255,255,.27)';
    ctx.fill();
  }
  function prepareSurface(canvas) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function drawBoard(now) {
    const surface = prepareSurface(boardCanvas);
    if (!surface || !engine) return;
    const { ctx, w, h } = surface;
    const cell = Math.min(w / COLS, h / ROWS);
    const ox = (w - cell * COLS) / 2;
    const oy = (h - cell * ROWS) / 2;

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#111d1f');
    bg.addColorStop(0.55, '#0c1517');
    bg.addColorStop(1, '#091012');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.06, 0, w * 0.5, h * 0.06, w * 0.95);
    glow.addColorStop(0, 'rgba(127,220,255,.075)');
    glow.addColorStop(1, 'rgba(127,220,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    if (state.settings.grid) {
      ctx.strokeStyle = 'rgba(185,220,215,.065)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = 1; c < COLS; c++) {
        const x = ox + c * cell;
        ctx.moveTo(x, oy);
        ctx.lineTo(x, oy + ROWS * cell);
      }
      for (let r = 1; r < ROWS; r++) {
        const y = oy + r * cell;
        ctx.moveTo(ox, y);
        ctx.lineTo(ox + COLS * cell, y);
      }
      ctx.stroke();
    }

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const type = engine.board[r][c];
        if (type) drawBlock(ctx, ox + c * cell, oy + r * cell, cell, type);
      }
    }

    if (engine.current && (engine.status === 'playing' || engine.status === 'paused')) {
      const matrix = engine.getMatrix();
      const cur = engine.current;
      const gy = engine.ghostY();
      if (state.settings.ghost && gy !== cur.y) {
        for (let r = 0; r < matrix.length; r++) {
          for (let c = 0; c < matrix[r].length; c++) {
            if (matrix[r][c] && gy + r >= 0) drawBlock(ctx, ox + (cur.x + c) * cell, oy + (gy + r) * cell, cell, cur.type, 'ghost');
          }
        }
      }
      for (let r = 0; r < matrix.length; r++) {
        for (let c = 0; c < matrix[r].length; c++) {
          if (matrix[r][c] && cur.y + r >= 0) drawBlock(ctx, ox + (cur.x + c) * cell, oy + (cur.y + r) * cell, cell, cur.type);
        }
      }
    }

    for (const p of particles) {
      const life = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = Math.min(1, life * 1.25);
      ctx.fillStyle = p.color;
      roundedPath(ctx, p.x - p.size / 2, p.y - p.size / 2, p.size, p.size, p.size * 0.25);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPieceCentered(ctx, type, cx, cy, maxW, maxH) {
    const matrix = BASE_SHAPES[type];
    let minR = 9, maxR = -1, minC = 9, maxC = -1;
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        if (!matrix[r][c]) continue;
        minR = Math.min(minR, r); maxR = Math.max(maxR, r);
        minC = Math.min(minC, c); maxC = Math.max(maxC, c);
      }
    }
    const rows = maxR - minR + 1;
    const cols = maxC - minC + 1;
    const cell = Math.min(maxW / cols, maxH / rows);
    const x0 = cx - (cols * cell) / 2 - minC * cell;
    const y0 = cy - (rows * cell) / 2 - minR * cell;
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        if (matrix[r][c]) drawBlock(ctx, x0 + c * cell, y0 + r * cell, cell, type);
      }
    }
  }
  function drawHold() {
    if (!engine) return;
    const surface = prepareSurface(holdCanvas);
    if (!surface) return;
    const { ctx, w, h } = surface;
    if (engine.hold) {
      drawPieceCentered(ctx, engine.hold, w / 2, h / 2, w * 0.86, h * 0.8);
    } else {
      const box = Math.min(w, h) * 0.29;
      const gap = Math.max(2, box * 0.12);
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 2; c++) {
          const x = w / 2 - box - gap / 2 + c * (box + gap);
          const y = h / 2 - box - gap / 2 + r * (box + gap);
          roundedPath(ctx, x, y, box, box, box * 0.25);
          ctx.fillStyle = 'rgba(255,255,255,.035)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,.145)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    }
    const used = !!engine.holdUsed;
    if (used !== lastHoldUsed || engine.hold !== lastHoldType) {
      lastHoldUsed = used;
      lastHoldType = engine.hold;
      holdBtn.classList.toggle('is-used', used);
      const text = used ? '本块已暂存' : (engine.hold ? '点击换位' : '点击暂存');
      if (text !== lastHoldStateText) {
        lastHoldStateText = text;
        holdState.textContent = text;
      }
    }
  }
  function drawNext() {
    if (!engine) return;
    const surface = prepareSurface(nextCanvas);
    if (!surface) return;
    const { ctx, w, h } = surface;
    const slots = 5;
    const slotH = h / slots;
    for (let i = 0; i < slots; i++) {
      const type = engine.queue[i];
      if (!type) continue;
      drawPieceCentered(ctx, type, w / 2, slotH * (i + 0.5), w * 0.86, slotH * 0.63);
      if (i < slots - 1) {
        ctx.beginPath();
        ctx.moveTo(w * 0.17, Math.round((i + 1) * slotH) + 0.5);
        ctx.lineTo(w * 0.83, Math.round((i + 1) * slotH) + 0.5);
        ctx.strokeStyle = 'rgba(255,255,255,.065)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
  function renderSurfaces(now) {
    if (view !== 'game' || !engine) return;
    drawBoard(now || performance.now());
    drawHold();
    drawNext();
  }

  function renderHero() {
    if (!heroBoard || !heroBoard.clientWidth) return;
    const surface = prepareSurface(heroBoard);
    if (!surface) return;
    const { ctx, w, h } = surface;
    const cell = Math.min(w / COLS, h / ROWS);
    const ox = (w - cell * COLS) / 2;
    const oy = (h - cell * ROWS) / 2;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#122326');
    bg.addColorStop(0.5, '#0d191b');
    bg.addColorStop(1, '#091215');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.15, 0, w * 0.5, h * 0.15, w * 1.1);
    glow.addColorStop(0, 'rgba(127,220,255,.11)');
    glow.addColorStop(1, 'rgba(127,220,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(185,225,220,.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 1; c < COLS; c++) {
      const x = ox + c * cell;
      ctx.moveTo(x, oy); ctx.lineTo(x, oy + ROWS * cell);
    }
    for (let r = 1; r < ROWS; r++) {
      const y = oy + r * cell;
      ctx.moveTo(ox, y); ctx.lineTo(ox + COLS * cell, y);
    }
    ctx.stroke();
    const rows = [
      '..........', '..........', '..........', '..........', '..........',
      '..........', '..........', '..........', '..........', '..........',
      '..........', '..........', '...IT..L..', '...S.OOLL.', '..SSOOOL..',
      '.SSSTTO..Z', '.JOOOTTTZZ', 'JJOOTSSZI.', 'JLLLLSSZZI', 'JJJLSSZZTI'
    ];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const type = rows[r][c];
        if (type && COLORS[type]) drawBlock(ctx, ox + c * cell, oy + r * cell, cell, type);
      }
    }
    // A soft ghost and a still-falling T, composed just for the lobby artwork.
    const ghostCells = [[4, 10], [3, 11], [4, 11], [5, 11]];
    ghostCells.forEach(([c, r]) => drawBlock(ctx, ox + c * cell, oy + r * cell, cell, 'T', 'ghost'));
    const activeCells = [[4, 5], [3, 6], [4, 6], [5, 6]];
    activeCells.forEach(([c, r]) => drawBlock(ctx, ox + c * cell, oy + r * cell, cell, 'T'));
  }

  // ───────────────────────────── particles ─────────────────────────────
  function spawnClearParticles(event) {
    if (prefersReducedMotion() || !boardCanvas.clientWidth) return;
    const w = boardCanvas.clientWidth;
    const h = boardCanvas.clientHeight;
    const cell = Math.min(w / COLS, h / ROWS);
    const ox = (w - cell * COLS) / 2;
    const oy = (h - cell * ROWS) / 2;
    const palette = Object.values(COLORS);
    const rows = event.rows && event.rows.length ? event.rows : [ROWS - 1];
    const countPerRow = event.perfect ? 19 : 12;
    for (const row of rows) {
      for (let i = 0; i < countPerRow; i++) {
        const color = palette[Math.floor(Math.random() * palette.length)];
        const life = 430 + Math.random() * 340;
        particles.push({
          x: ox + Math.random() * cell * COLS,
          y: oy + (row + 0.5) * cell + (Math.random() - 0.5) * cell * 0.55,
          vx: (Math.random() - 0.5) * cell * 11,
          vy: -cell * (3.2 + Math.random() * 7.6),
          size: Math.max(2.6, cell * (0.13 + Math.random() * 0.19)),
          color: Math.random() > 0.45 ? color.main : color.light,
          life, maxLife: life
        });
      }
    }
    if (particles.length > 280) particles.splice(0, particles.length - 280);
  }
  function updateParticles(dt) {
    if (!particles.length) return;
    const sec = Math.min(dt, 60) / 1000;
    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * sec;
      p.y += p.vy * sec;
      p.vy += 720 * sec;
      p.vx *= Math.pow(0.994, dt / 16.67);
    }
    particles = particles.filter((p) => p.life > 0);
  }

  // ───────────────────────────── HUD & mode UI ─────────────────────────────
  function setHud(key, value) {
    const nodes = hudEls[key];
    if (!nodes) return;
    for (const node of nodes) if (node.textContent !== value) node.textContent = value;
  }
  function configureModeUI(mode) {
    const meta = META[mode];
    const config = MODES[mode];
    gameView.dataset.mode = mode;
    gameModeName.textContent = config.name;
    gameBest.textContent = bestLabel(mode);
    hudTimerLabel.textContent = mode === 'time' || mode === 'daily' ? 'LEFT · 剩余' : (mode === 'zen' ? 'CALM · 时长' : 'TIME · 用时');
    lastTimerUrgent = null;
    lastProgressPercent = null;
    lastHoldUsed = null;
    lastHoldType = undefined;
    lastHoldStateText = '';
    setHud('score', '0');
    setHud('level', '1');
    setHud('lines', '0');
    setHud('time', mode === 'time' || mode === 'daily' ? '02:00' : '00:00');
  }
  function syncHud() {
    if (!engine) return;
    setHud('score', formatNumber(engine.score));
    setHud('level', String(engine.level));
    setHud('lines', String(engine.lines));
    let ratio = 0;
    let label = '';
    let value = '';
    let timeText = '';
    let urgent = false;
    if (activeMode === 'marathon') {
      const intoLevel = engine.lines % 10;
      ratio = intoLevel / 10;
      label = '下一等级 · LV.' + engine.level;
      value = intoLevel + ' / 10 行';
      timeText = formatClock(engine.elapsedMs);
    } else if (activeMode === 'sprint') {
      ratio = Math.min(1, engine.lines / SPRINT_GOAL);
      label = '冲线进度';
      value = Math.min(engine.lines, SPRINT_GOAL) + ' / ' + SPRINT_GOAL + ' 行';
      timeText = formatClock(engine.elapsedMs);
    } else if (activeMode === 'time' || activeMode === 'daily') {
      const duration = activeMode === 'daily' ? DAILY_MS : TIME_ATTACK_MS;
      const remaining = Math.max(0, duration - engine.elapsedMs);
      ratio = Math.min(1, engine.elapsedMs / duration);
      label = activeMode === 'daily' ? '每日挑战 · ' + formatDateShort(localDateKey(new Date())) : '限时冲分 · 已消行';
      value = activeMode === 'daily' ? '已消 ' + engine.lines + ' 行' : engine.lines + ' 行';
      timeText = formatClock(Math.ceil(remaining / 1000) * 1000);
      urgent = engine.status === 'playing' && remaining <= 15000;
    } else {
      ratio = 1;
      label = '随心而行 · 不加速';
      value = engine.lines + ' 行消行';
      timeText = formatClock(engine.elapsedMs);
    }
    if (hudObjectiveLabel.textContent !== label) hudObjectiveLabel.textContent = label;
    if (hudObjectiveValue.textContent !== value) hudObjectiveValue.textContent = value;
    const percent = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
    if (percent !== lastProgressPercent) {
      lastProgressPercent = percent;
      progressFill.style.transform = 'scaleX(' + (percent / 100) + ')';
      hudProgress.setAttribute('aria-valuenow', String(percent));
    }
    setHud('time', timeText);
    if (urgent !== lastTimerUrgent) {
      lastTimerUrgent = urgent;
      hudTimerCell.classList.toggle('is-urgent', urgent);
    }
  }
  function syncPauseButton() {
    if (!engine) return;
    const paused = engine.status === 'paused';
    pauseIcon.hidden = paused;
    playIcon.hidden = !paused;
    const unavailable = engine.status !== 'playing' && engine.status !== 'paused';
    pauseBtn.disabled = unavailable;
    pauseBtn.setAttribute('aria-label', paused ? '继续游戏' : '暂停游戏');
  }

  // ───────────────────────────── modal plumbing ─────────────────────────────
  const MODAL_IDS = ['guideModal', 'settingsModal', 'confirmModal', 'resultModal'];
  function refreshModalOpenState() {
    const anyOpen = MODAL_IDS.some((id) => { const node = $(id); return node && !node.hidden; });
    document.body.classList.toggle('modal-open', anyOpen);
  }
  function openModal(id) {
    const node = $(id);
    if (!node || !node.hidden) return;
    if (view === 'game' && engine && engine.status === 'playing') pauseGame();
    modalReturnFocus = document.activeElement;
    node.hidden = false;
    if (id === 'settingsModal') applySettingsUI();
    refreshModalOpenState();
    const focusTarget = node.querySelector('button, input');
    if (focusTarget) window.setTimeout(() => { try { focusTarget.focus({ preventScroll: true }); } catch (err) {} }, 30);
  }
  function closeModal(id) {
    const node = $(id);
    if (!node || node.hidden) return;
    node.hidden = true;
    refreshModalOpenState();
    if (modalReturnFocus && typeof modalReturnFocus.focus === 'function' && document.contains(modalReturnFocus)) {
      try { modalReturnFocus.focus({ preventScroll: true }); } catch (err) {}
    }
    modalReturnFocus = null;
  }
  document.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudio();
      playSfx('click');
      openModal(btn.dataset.open === 'guide' ? 'guideModal' : 'settingsModal');
    });
  });
  document.querySelectorAll('[data-close]').forEach((node) => node.addEventListener('click', () => closeModal(node.dataset.close)));
  document.querySelectorAll('[data-action="toggle-sound"]').forEach((btn) => btn.addEventListener('click', toggleSound));
  clearRecordsBtn.addEventListener('click', () => { playSfx('click'); modalReturnFocus = clearRecordsBtn; confirmModal.hidden = false; refreshModalOpenState(); window.setTimeout(() => confirmCancel.focus(), 30); });
  confirmCancel.addEventListener('click', () => { playSfx('click'); closeModal('confirmModal'); });
  confirmClear.addEventListener('click', () => {
    const keep = state.settings;
    const fresh = defaultState();
    fresh.settings = keep;
    state = fresh;
    ensureDailyCurrent();
    saveState();
    renderHome();
    closeModal('confirmModal');
    showToast('本机战绩已清空，设置已保留');
    playSfx('click');
  });

  // ───────────────────────────── result card ─────────────────────────────
  function showResultModal(summary, info) {
    const mode = summary.mode;
    const meta = META[mode];
    const config = MODES[mode];
    const record = state.records[mode];
    let kicker = config.short + ' · RUN COMPLETE';
    let title = '这一局，很漂亮。';
    let metricLabel = '本局得分';
    let metric = formatNumber(summary.score);
    let note = '';
    let stats = [];
    const goalDone = summary.reason === 'goal';
    const timeUp = summary.reason === 'time';

    if (mode === 'marathon') {
      title = info.newRecord ? '新纪录，落袋。' : (summary.score === 0 ? '先热热身。' : '封顶了，再来一局？');
      kicker = info.newRecord ? 'MARATHON · NEW BEST' : 'MARATHON · RUN OVER';
      if (info.newRecord) {
        note = info.previousRaw !== null
          ? '刷新个人最佳，比之前的 ' + info.previous + ' 多了 ' + formatNumber(summary.score - info.previousRaw) + ' 分。这就是你的新起点。'
          : '第一条有效纪录已写下，个人最佳现在是 ' + formatNumber(summary.score) + ' 分。';
      } else if (record.bestScore > 0) {
        note = '个人最佳仍是 ' + formatNumber(record.bestScore) + ' 分。这一局差 ' + formatNumber(Math.max(0, record.bestScore - summary.score)) + ' 分，稳住节奏，下次更近。';
      } else {
        note = '先把熟悉的旋转和落点找回来，分数会跟着来。';
      }
      stats = [['消行', summary.lines], ['等级', summary.level], ['最高连击', summary.maxCombo], ['落下方块', summary.pieces]];
    } else if (mode === 'sprint') {
      if (goalDone) {
        metricLabel = '完赛用时';
        metric = formatPrecise(summary.elapsedMs);
        title = info.newRecord ? '40 行，拿下。' : '稳稳冲过终点。';
        kicker = info.newRecord ? 'SPRINT 40 · NEW BEST' : 'SPRINT 40 · COMPLETE';
        if (info.newRecord) {
          note = info.previousRaw !== null
            ? '比之前的 ' + info.previous + ' 快了 ' + formatPrecise(Math.max(0, info.previousRaw - summary.elapsedMs)) + '。手感正在升温。'
            : '第一次完赛，先把这个时间记下来，下一次从这里更快出发。';
        } else {
          note = '距离最佳用时 ' + formatPrecise(record.bestMs) + ' 还差 ' + formatPrecise(Math.max(0, summary.elapsedMs - record.bestMs)) + '。节奏已经很稳。';
        }
        stats = [['本局得分', formatNumber(summary.score)], ['消行', summary.lines], ['最高连击', summary.maxCombo], ['T-SPIN', summary.tspins]];
      } else {
        kicker = 'SPRINT 40 · RUN OVER';
        title = summary.lines >= 30 ? '就差临门一脚。' : '先找找节奏。';
        metricLabel = '本次冲线进度';
        metric = Math.min(summary.lines, SPRINT_GOAL) + ' / ' + SPRINT_GOAL + ' 行';
        note = '还差 ' + Math.max(0, SPRINT_GOAL - summary.lines) + ' 行到终点。先把摆放稳住，速度自然会来。封顶的尝试不会影响最佳用时。';
        stats = [['本局得分', formatNumber(summary.score)], ['用时', formatPrecise(summary.elapsedMs)], ['最高连击', summary.maxCombo], ['落下方块', summary.pieces]];
      }
    } else if (mode === 'time') {
      kicker = info.newRecord ? 'TIME ATTACK · NEW BEST' : 'TIME ATTACK · TIME UP';
      title = info.newRecord ? '两分钟，新高度。' : '时间到，收工。';
      metricLabel = '本局得分';
      metric = formatNumber(summary.score);
      if (info.newRecord) {
        note = info.previousRaw !== null
          ? '刷新个人最佳，比之前的 ' + info.previous + ' 多了 ' + formatNumber(summary.score - info.previousRaw) + ' 分。把这份节奏记住。'
          : '新的个人最佳已记下。下一次，试着把连击接得更长。';
      } else if (record.bestScore > 0) {
        note = '个人最佳仍是 ' + formatNumber(record.bestScore) + ' 分，本局差 ' + formatNumber(Math.max(0, record.bestScore - summary.score)) + ' 分。再来一次，把空隙补上。';
      } else {
        note = '时间已经走完，节奏才刚刚开始。';
      }
      stats = [['消行', summary.lines], ['等级', summary.level], ['最高连击', summary.maxCombo], ['落下方块', summary.pieces]];
    } else if (mode === 'daily') {
      kicker = info.newRecord ? 'DAILY · NEW TODAY BEST' : 'DAILY · TIME UP';
      title = info.newRecord ? '今日新高，漂亮。' : '今天的手感，记下了。';
      metricLabel = '本局得分';
      metric = formatNumber(summary.score);
      if (info.newRecord) {
        note = info.previousRaw !== null
          ? '今天的最佳刷新为 ' + formatNumber(record.todayBest) + ' 分，比上次多了 ' + formatNumber(summary.score - info.previousRaw) + ' 分。同一套序列，随时再来。'
          : '今天的第一个成绩已记下：' + formatNumber(record.todayBest) + ' 分。同一套序列，随时再来刷新它。';
      } else {
        note = '今日最佳仍是 ' + formatNumber(record.todayBest) + ' 分。每天的序列都会刷新，明天再来试试不同的开局。';
      }
      stats = [['消行', summary.lines], ['等级', summary.level], ['最高连击', summary.maxCombo], ['落下方块', summary.pieces]];
    } else {
      kicker = info.newRecord ? 'ZEN · NEW QUIET BEST' : 'ZEN · SESSION SAVED';
      title = info.newRecord ? '慢慢来，也很厉害。' : '这一局，刚刚好。';
      metricLabel = '本局消行';
      metric = summary.lines + ' 行';
      if (info.newRecord) {
        note = info.previousRaw !== null
          ? '刷新最多消行纪录，从 ' + info.previousRaw + ' 行来到 ' + summary.lines + ' 行。心慢下来，手反而更稳。'
          : '第一次静心记录已保存。不必赶时间，下一次再多留一会儿。';
      } else if (record.bestLines > 0) {
        note = '个人最多仍是 ' + record.bestLines + ' 行，这一局 ' + summary.lines + ' 行。慢慢来，也很不错。';
      } else {
        note = '这一次没有消行也没关系，放松本身就是收获。';
      }
      stats = [['本局得分', formatNumber(summary.score)], ['最高连击', summary.maxCombo], ['T-SPIN', summary.tspins], ['落下方块', summary.pieces]];
    }

    resultKicker.textContent = kicker;
    resultTitle.textContent = title;
    resultMode.textContent = config.name + ' / ' + config.short;
    resultMetricLabel.textContent = metricLabel;
    resultMetric.textContent = metric;
    resultBadge.hidden = !info.newRecord;
    resultBadge.textContent = mode === 'daily' ? '今日新高' : '新纪录';
    resultStats.textContent = '';
    stats.forEach(([key, val]) => {
      const item = makeEl('div');
      item.appendChild(makeEl('span', '', key));
      item.appendChild(makeEl('strong', '', String(val)));
      resultStats.appendChild(item);
    });
    resultNote.textContent = note;
    resultAgain.firstElementChild.textContent = mode === 'zen' ? '再静一局' : '再来一局';
    resultModal.hidden = false;
    refreshModalOpenState();
    window.setTimeout(() => { try { resultAgain.focus({ preventScroll: true }); } catch (err) {} }, 60);
  }
  function hideResultModal() {
    resultModal.hidden = true;
    refreshModalOpenState();
  }

  // ───────────────────────────── engine events ─────────────────────────────
  function processEvents() {
    if (!engine) return;
    const events = engine.events.splice(0);
    for (const event of events) {
      if (event.type === 'lock') {
        playSfx('lock');
      } else if (event.type === 'clear') {
        if (event.lines > 0) {
          spawnClearParticles(event);
          triggerShake(event.lines >= 4 || event.tspin === 'full' || event.perfect);
          vibrate(event.lines >= 4 ? [14, 28, 18] : [9]);
        }
        const big = event.lines >= 4 || event.tspin === 'full' || event.perfect;
        showCallout(event.label, big);
        playSfx('clear', event);
        if (engine.level > lastNotifiedLevel) {
          lastNotifiedLevel = engine.level;
          playSfx('levelup');
        }
      } else if (event.type === 'hold') {
        playSfx('hold');
      } else if (event.type === 'rescue') {
        showCallout('清风 · 空间已释放');
        playSfx('rescue');
        vibrate([8, 18, 8]);
      } else if (event.type === 'finish') {
        handleFinish(event.summary);
      }
    }
  }
  function handleFinish(summary) {
    const info = recordResult(summary);
    if (summary.reason === 'goal' || (summary.mode === 'daily' && summary.reason === 'time')) {
      playSfx('goal');
      vibrate([15, 35, 20, 35, 25]);
    } else if (summary.reason === 'ended') {
      playSfx('goal');
      vibrate([12, 25, 12]);
    } else {
      playSfx('gameover');
      vibrate([25, 45, 25]);
    }
    syncHud();
    showResultModal(summary, info);
  }
  function afterAction() {
    if (!engine) return;
    processEvents();
    syncHud();
    renderSurfaces(performance.now());
    if (engine.status === 'over' && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  // ───────────────────────────── game loop ─────────────────────────────
  function scheduleGameLoop() {
    if (rafId || view !== 'game' || !engine) return;
    lastFrame = performance.now();
    rafId = requestAnimationFrame(gameLoop);
  }
  function gameLoop(now) {
    rafId = 0;
    if (view !== 'game' || !engine) return;
    const dt = Math.min(250, Math.max(0, now - lastFrame));
    lastFrame = now;
    if (engine.status === 'playing') {
      engine.tick(dt);
      processEvents();
    }
    updateParticles(dt);
    syncHud();
    renderSurfaces(now);
    if (view === 'game' && engine && engine.status !== 'over') rafId = requestAnimationFrame(gameLoop);
  }

  // ───────────────────────────── pause / navigation ─────────────────────────────
  function pauseGame() {
    if (!engine || engine.status !== 'playing') return;
    engine.pause();
    stopRepeats();
    gesture = null;
    syncPauseButton();
    ovKicker.textContent = 'PAUSED · 已暂停';
    ovTitle.textContent = '先喘口气。';
    const lines = {
      marathon: '节奏还在，方块会等你回来。',
      sprint: '计时已停下，准备好再继续冲刺。',
      time: '倒计时已停下，把呼吸调匀再继续。',
      zen: '不急，按自己的节奏来。',
      daily: '今天的题目还在这里，想好了再继续。'
    };
    ovText.textContent = lines[activeMode] || '方块会等你回来。';
    ovPrimary.textContent = '继续游戏';
    ovRestart.textContent = '重新开始';
    ovExit.textContent = activeMode === 'zen' ? '结束并保存本局' : '退出本局';
    gameOverlay.hidden = false;
    playSfx('pause');
    window.setTimeout(() => { if (engine && engine.status === 'paused') { try { ovPrimary.focus({ preventScroll: true }); } catch (err) {} } }, 40);
  }
  function resumeGame() {
    if (!engine || engine.status !== 'paused') return;
    engine.resume();
    gameOverlay.hidden = true;
    syncPauseButton();
    lastFrame = performance.now();
    scheduleGameLoop();
    playSfx('resume');
    try { boardCanvas.focus({ preventScroll: true }); } catch (err) {}
  }
  function togglePause() {
    if (!engine) return;
    if (engine.status === 'playing') pauseGame();
    else if (engine.status === 'paused') resumeGame();
  }
  function stopRepeats() {
    if (holdDelay) { clearTimeout(holdDelay); holdDelay = 0; }
    if (holdInterval) { clearInterval(holdInterval); holdInterval = 0; }
    document.querySelectorAll('.pad-key.is-down').forEach((node) => node.classList.remove('is-down'));
  }
  function clearInputState() {
    stopRepeats();
    gesture = null;
  }
  function navigateHome() {
    clearInputState();
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    closeModal('guideModal');
    closeModal('settingsModal');
    closeModal('confirmModal');
    hideResultModal();
    engine = null;
    activeMode = null;
    particles = [];
    calloutEl.classList.remove('is-visible', 'is-big');
    gameOverlay.hidden = true;
    gameView.hidden = true;
    homeView.hidden = false;
    document.body.classList.remove('in-game');
    refreshModalOpenState();
    view = 'home';
    renderHome();
    requestAnimationFrame(() => { renderHero(); window.scrollTo(0, 0); });
  }
  function startGame(modeId) {
    const mode = MODES[modeId] ? modeId : 'marathon';
    clearInputState();
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    modalReturnFocus = null;
    closeModal('guideModal');
    closeModal('settingsModal');
    closeModal('confirmModal');
    hideResultModal();
    particles = [];
    window.clearTimeout(calloutTimeout);
    calloutEl.classList.remove('is-visible', 'is-big');
    if (mode === 'daily') ensureDailyCurrent();
    const options = { mode };
    if (mode === 'daily') options.seed = Core.dailySeed(localDateKey(new Date()));
    activeMode = mode;
    engine = new Engine(options);
    engine.start();
    lastNotifiedLevel = engine.level;
    gameOverlay.hidden = true;
    homeView.hidden = true;
    gameView.hidden = false;
    view = 'game';
    document.body.classList.add('in-game');
    refreshModalOpenState();
    configureModeUI(mode);
    syncPauseButton();
    renderSurfaces(performance.now());
    syncHud();
    try { window.scrollTo(0, 0); } catch (err) {}
    ensureAudio();
    playSfx('start');
    vibrate(8);
    try { boardCanvas.focus({ preventScroll: true }); } catch (err) {}
    scheduleGameLoop();
  }

  // ───────────────────────────── gameplay actions ─────────────────────────────
  function doAction(act) {
    if (!engine || engine.status !== 'playing') return false;
    let changed = false;
    if (act === 'left' || act === 'right') {
      changed = engine.move(act === 'left' ? -1 : 1);
      if (changed) playSfx('move');
    } else if (act === 'down') {
      const moved = engine.softDrop();
      if (moved) { playSfx('soft'); changed = true; }
      else { changed = true; afterAction(); return changed; }
    } else if (act === 'cw' || act === 'ccw') {
      changed = engine.rotate(act === 'cw' ? 1 : -1);
      if (changed) playSfx('rotate');
    } else if (act === 'drop') {
      const distance = engine.hardDrop();
      if (distance > 0) { playSfx('hardDrop'); vibrate(7); }
      afterAction();
      return true;
    }
    if (changed) afterAction();
    return changed;
  }
  function doHold() {
    if (!engine || engine.status !== 'playing') return;
    if (!engine.canHoldPiece()) {
      playSfx('deny');
      showToast('当前方块不能再次暂存');
      return;
    }
    engine.tryHold();
    afterAction();
  }

  // keyboard
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      if (!confirmModal.hidden) { closeModal('confirmModal'); event.preventDefault(); return; }
      if (!settingsModal.hidden) { closeModal('settingsModal'); event.preventDefault(); return; }
      if (!guideModal.hidden) { closeModal('guideModal'); event.preventDefault(); return; }
      if (!resultModal.hidden) { navigateHome(); event.preventDefault(); return; }
      if (view === 'game' && engine && (engine.status === 'playing' || engine.status === 'paused')) { togglePause(); event.preventDefault(); }
      return;
    }
    if (MODAL_IDS.some((id) => !$(id).hidden)) return;
    if (view !== 'game' || !engine) return;
    if (event.code === 'KeyP') {
      if (!event.repeat) togglePause();
      event.preventDefault();
      return;
    }
    if (engine.status !== 'playing') return;
    let handled = true;
    if (event.code === 'ArrowLeft' || event.key === 'ArrowLeft') doAction('left');
    else if (event.code === 'ArrowRight' || event.key === 'ArrowRight') doAction('right');
    else if (event.code === 'ArrowDown' || event.key === 'ArrowDown') doAction('down');
    else if (event.code === 'ArrowUp' || event.code === 'KeyX' || event.key === 'x' || event.key === 'X') { ensureAudio(); if (!event.repeat) doAction('cw'); }
    else if (event.code === 'KeyZ' || event.key === 'z' || event.key === 'Z') { ensureAudio(); if (!event.repeat) doAction('ccw'); }
    else if (event.code === 'Space' || event.key === ' ') { ensureAudio(); if (!event.repeat) doAction('drop'); }
    else if (event.code === 'KeyC' || event.key === 'c' || event.key === 'C') { ensureAudio(); if (!event.repeat) doHold(); }
    else handled = false;
    if (handled) event.preventDefault();
  });

  // pad buttons: pointerdown for immediate response, timers for long press
  pad.querySelectorAll('.pad-key').forEach((button) => {
    const act = button.dataset.act;
    button.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      if (!engine || engine.status !== 'playing') return;
      ensureAudio();
      stopRepeats();
      doAction(act);
      if ((act === 'left' || act === 'right' || act === 'down') && engine && engine.status === 'playing') {
        button.classList.add('is-down');
        const delay = act === 'down' ? 150 : 155;
        const interval = act === 'down' ? 30 : 42;
        holdDelay = window.setTimeout(() => {
          holdDelay = 0;
          holdInterval = window.setInterval(() => {
            if (!engine || engine.status !== 'playing') { stopRepeats(); return; }
            doAction(act);
          }, interval);
        }, delay);
      } else {
        button.classList.add('is-down');
        window.setTimeout(() => button.classList.remove('is-down'), 90);
      }
    });
    button.addEventListener('pointerup', stopRepeats);
    button.addEventListener('pointercancel', stopRepeats);
    button.addEventListener('lostpointercapture', stopRepeats);
    button.addEventListener('click', (event) => {
      if (event.detail === 0 && engine && engine.status === 'playing') {
        ensureAudio();
        doAction(act);
      }
    });
  });
  window.addEventListener('pointerup', stopRepeats);
  window.addEventListener('pointercancel', stopRepeats);
  window.addEventListener('blur', clearInputState);
  holdBtn.addEventListener('click', () => {
    ensureAudio();
    doHold();
    try { boardCanvas.focus({ preventScroll: true }); } catch (err) {}
  });
  pauseBtn.addEventListener('click', () => { ensureAudio(); togglePause(); });
  gameTopBack.addEventListener('click', () => {
    if (!engine) { navigateHome(); return; }
    if (engine.status === 'playing') pauseGame();
    else if (engine.status === 'over') navigateHome();
    else if (engine.status === 'paused') showToast('选择「继续游戏」或「退出本局」');
  });
  ovPrimary.addEventListener('click', () => { ensureAudio(); resumeGame(); });
  ovRestart.addEventListener('click', () => { ensureAudio(); startGame(activeMode); });
  ovExit.addEventListener('click', () => {
    ensureAudio();
    if (!engine) return;
    if (activeMode === 'zen') {
      engine.finishRun('ended');
      processEvents();
      renderSurfaces(performance.now());
      return;
    }
    navigateHome();
  });
  resultAgain.addEventListener('click', () => { ensureAudio(); playSfx('click'); startGame(activeMode); });
  resultHome.addEventListener('click', () => { playSfx('click'); navigateHome(); });

  // board gestures: tap rotates, slide moves, vertical slide soft-drops, quick swipes drop or hold
  boardCanvas.addEventListener('pointerdown', (event) => {
    if (!engine || engine.status !== 'playing') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    ensureAudio();
    stopRepeats();
    const rect = boardCanvas.getBoundingClientRect();
    gesture = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY,
      lastX: event.clientX, lastY: event.clientY, startedAt: performance.now(),
      moved: false, cell: Math.min(rect.width / COLS, rect.height / ROWS)
    };
    try { boardCanvas.setPointerCapture(event.pointerId); } catch (err) {}
    try { boardCanvas.focus({ preventScroll: true }); } catch (err) {}
  });
  boardCanvas.addEventListener('pointermove', (event) => {
    const g = gesture;
    if (!g || g.id !== event.pointerId || !engine || engine.status !== 'playing') return;
    event.preventDefault();
    const thresholdX = Math.max(13, g.cell * 0.72);
    const thresholdY = Math.max(15, g.cell * 0.86);
    let changed = false;
    let guard = 0;
    while (event.clientX - g.lastX >= thresholdX && guard++ < 16) {
      if (engine.status !== 'playing') break;
      if (engine.move(1)) { changed = true; g.moved = true; g.lastX += thresholdX; playSfx('move'); }
      else { g.lastX = event.clientX; break; }
    }
    while (g.lastX - event.clientX >= thresholdX && guard++ < 24) {
      if (engine.status !== 'playing') break;
      if (engine.move(-1)) { changed = true; g.moved = true; g.lastX -= thresholdX; playSfx('move'); }
      else { g.lastX = event.clientX; break; }
    }
    while (event.clientY - g.lastY >= thresholdY && guard++ < 40) {
      if (engine.status !== 'playing') break;
      const result = engine.softDrop();
      g.moved = true;
      changed = true;
      if (result > 0) { g.lastY += thresholdY; playSfx('soft'); }
      else { g.lastY = event.clientY; break; }
    }
    if (changed) afterAction();
  });
  function finishGesture(event) {
    const g = gesture;
    if (!g || g.id !== event.pointerId) return;
    gesture = null;
    try { boardCanvas.releasePointerCapture(event.pointerId); } catch (err) {}
    if (!engine || engine.status !== 'playing') return;
    if (event.type !== 'pointerup') return;
    const rect = boardCanvas.getBoundingClientRect();
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    const elapsed = performance.now() - g.startedAt;
    if (!g.moved && Math.abs(dx) < 10 && Math.abs(dy) < 10 && elapsed < 520) {
      doAction('cw');
      return;
    }
    const vertical = Math.abs(dy) > Math.abs(dx) * 1.4;
    if (vertical && dy > Math.max(32, rect.height * 0.065) && elapsed < 440) {
      doAction('drop');
      return;
    }
    if (vertical && dy < -Math.max(30, rect.height * 0.06) && elapsed < 540) {
      doHold();
    }
  }
  boardCanvas.addEventListener('pointerup', finishGesture);
  boardCanvas.addEventListener('pointercancel', finishGesture);
  boardCanvas.addEventListener('lostpointercapture', finishGesture);
  boardCanvas.addEventListener('contextmenu', (event) => event.preventDefault());

  // ───────────────────────────── navigation & global wiring ─────────────────────────────
  document.querySelectorAll('[data-scroll]').forEach((button) => {
    button.addEventListener('click', () => {
      if (view !== 'home') navigateHome();
      const target = $(button.dataset.scroll);
      if (target) {
        window.setTimeout(() => target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' }), view === 'home' ? 0 : 80);
      }
    });
  });
  document.querySelectorAll('[data-home-top]').forEach((button) => button.addEventListener('click', () => {
    if (view !== 'home') navigateHome();
    else window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }));
  document.querySelectorAll('[data-mode]').forEach((button) => {
    if (button.id === 'gameView') return;
    button.addEventListener('click', () => {
      ensureAudio();
      playSfx('click');
      startGame(button.dataset.mode);
    });
  });
  $('heroPlay').addEventListener('click', () => {
    ensureAudio();
    playSfx('click');
    startGame('daily');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInputState();
      if (view === 'game' && engine && engine.status === 'playing') pauseGame();
    } else {
      lastFrame = performance.now();
    }
  });
  let resizeQueued = false;
  window.addEventListener('resize', () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      if (view === 'home') renderHero();
      else if (engine) { renderSurfaces(performance.now()); }
    });
  });
  window.addEventListener('pagehide', saveState);

  // Boot
  ensureDailyCurrent();
  applySettingsUI();
  renderHome();
  requestAnimationFrame(renderHero);

  // Serve a fully offline-capable app shell when hosted over HTTPS or localhost.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    });
  }
})();
