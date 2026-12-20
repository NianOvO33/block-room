/*
 * BLOCK ROOM — deterministic Tetris rules engine (no DOM dependencies).
 * Units: milliseconds for time, CSS-independent integers for board cells.
 */
(function (root) {
  'use strict';

  const COLS = 10;
  const ROWS = 20;
  const TYPE_ORDER = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
  const QUEUE_SIZE = 7;
  const LOCK_DELAY = 500;
  const MAX_LOCK_RESETS = 15;
  const PREVIEW_COUNT = 5;

  const MODES = {
    marathon: { id: 'marathon', name: '经典无尽', short: 'MARATHON', goalLines: null, durationMs: null },
    sprint: { id: 'sprint', name: '40行竞速', short: 'SPRINT 40', goalLines: 40, durationMs: null },
    time: { id: 'time', name: '限时冲分', short: 'TIME ATTACK', goalLines: null, durationMs: 120000 },
    zen: { id: 'zen', name: '禅意模式', short: 'ZEN', goalLines: null, durationMs: null },
    daily: { id: 'daily', name: '每日挑战', short: 'DAILY', goalLines: null, durationMs: 120000 }
  };

  // Four clockwise SRS orientations. Positive x is right; positive y is down.
  const BASE_SHAPES = {
    I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    O: [[1, 1], [1, 1]],
    T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
    J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]]
  };

  const COLORS = {
    I: { light: '#b6f4ff', main: '#38c9f5', dark: '#147da7' },
    O: { light: '#fff09a', main: '#ffd447', dark: '#d89915' },
    T: { light: '#dac6ff', main: '#a382ff', dark: '#6949d1' },
    S: { light: '#c7ffbe', main: '#8bdc73', dark: '#46964e' },
    Z: { light: '#ffc0c0', main: '#ff6e75', dark: '#c43e55' },
    J: { light: '#a9c9ff', main: '#5a8dff', dark: '#2f56c7' },
    L: { light: '#ffd2a1', main: '#ff9a50', dark: '#ca5f20' }
  };

  function rotateCW(matrix) {
    const n = matrix.length;
    const out = Array.from({ length: n }, () => Array(n).fill(0));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) out[r][c] = matrix[n - 1 - c][r];
    }
    return out;
  }

  const ROTATIONS = {};
  TYPE_ORDER.forEach((type) => {
    const states = [BASE_SHAPES[type]];
    if (type !== 'O') {
      for (let i = 1; i < 4; i++) states.push(rotateCW(states[i - 1]));
    }
    ROTATIONS[type] = states;
  });

  // SRS wall-kick data, converted to screen coordinates (down is positive).
  const JLSTZ_KICKS = {
    '0>1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    '1>0': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    '1>2': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    '2>1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    '2>3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    '3>2': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    '3>0': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    '0>3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]]
  };
  const I_KICKS = {
    '0>1': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
    '1>0': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
    '1>2': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
    '2>1': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
    '2>3': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
    '3>2': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
    '3>0': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
    '0>3': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]]
  };

  function getKicks(type, from, to, direction) {
    if (type === 'O') return [[0, 0]];
    const table = type === 'I' ? I_KICKS : JLSTZ_KICKS;
    if (direction > 0) return table[from + '>' + to];
    // A counter-clockwise kick is the inverse of the clockwise kick back again.
    return table[to + '>' + from].map(([dx, dy]) => [-dx, -dy]);
  }

  function emptyBoard() {
    return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  }

  function createSeededRandom(seed) {
    let a = Number(seed) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(text) {
    let hash = 2166136261 >>> 0;
    const str = String(text);
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function dailySeed(dateKey) {
    return hashSeed('blockroom:daily:' + dateKey);
  }

  function cellsOf(matrix, x, y) {
    const out = [];
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        if (matrix[r][c]) out.push([x + c, y + r]);
      }
    }
    return out;
  }

  class Engine {
    constructor(options) {
      const opts = typeof options === 'string' ? { mode: options } : (options || {});
      this.mode = MODES[opts.mode] ? opts.mode : 'marathon';
      this.config = MODES[this.mode];
      if (typeof opts.random === 'function') this.random = opts.random;
      else if (opts.seed !== undefined) this.random = createSeededRandom(opts.seed);
      else this.random = Math.random;
      this.reset();
    }

    reset() {
      this.board = emptyBoard();
      this.bag = [];
      this.queue = [];
      this.hold = null;
      this.holdUsed = false;
      this.current = null;
      this.status = 'ready';
      this.finishReason = null;
      this.summary = null;
      this.score = 0;
      this.lines = 0;
      this.level = 1;
      this.elapsedMs = 0;
      this.pieces = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.b2b = false;
      this.tspins = 0;
      this.tetrises = 0;
      this.gravityAcc = 0;
      this.lockTimer = 0;
      this.lockResets = 0;
      this.lastMoveRotate = false;
      this.lastKick = 0;
      this.lastResult = null;
      this.events = [];
      this.fillQueue();
    }

    fillQueue() {
      while (this.queue.length < QUEUE_SIZE) {
        if (this.bag.length === 0) {
          this.bag = TYPE_ORDER.slice();
          for (let i = this.bag.length - 1; i > 0; i--) {
            const j = Math.floor(this.random() * (i + 1));
            const tmp = this.bag[i];
            this.bag[i] = this.bag[j];
            this.bag[j] = tmp;
          }
        }
        this.queue.push(this.bag.pop());
      }
    }

    start() {
      this.reset();
      this.status = 'playing';
      this._spawn();
      return this;
    }

    pause() {
      if (this.status !== 'playing') return false;
      this.status = 'paused';
      return true;
    }

    resume() {
      if (this.status !== 'paused') return false;
      this.status = 'playing';
      return true;
    }

    finishRun(reason) {
      if (this.status !== 'playing' && this.status !== 'paused') return false;
      this.status = 'playing';
      this._finish(reason || 'ended');
      return true;
    }

    _spawn(type) {
      const nextType = type === undefined ? this.queue.shift() : type;
      this.fillQueue();
      let attempts = 0;
      while (this.mode === 'zen' && this.collides(BASE_SHAPES[nextType], nextType === 'O' ? 4 : 3, 0) && attempts < 6) {
        // Zen's "breeze": recycle the bottom four rows to make room again.
        this.board.splice(ROWS - 4, 4);
        for (let i = 0; i < 4; i++) this.board.unshift(Array(COLS).fill(null));
        attempts++;
        this.events.push({ type: 'rescue' });
      }
      this.current = { type: nextType, rotation: 0, x: nextType === 'O' ? 4 : 3, y: 0 };
      this.holdUsed = false;
      this.lastMoveRotate = false;
      this.lastKick = 0;
      this.lockTimer = 0;
      this.lockResets = 0;
      this.gravityAcc = 0;
      if (this.collides(this.getMatrix(), this.current.x, this.current.y)) {
        this.current = null;
        this._finish('topout');
        return false;
      }
      return true;
    }

    getMatrix(type, rotation) {
      const t = type || this.current.type;
      const r = rotation === undefined ? this.current.rotation : rotation;
      return ROTATIONS[t][r];
    }

    collides(matrix, x, y) {
      for (let r = 0; r < matrix.length; r++) {
        for (let c = 0; c < matrix[r].length; c++) {
          if (!matrix[r][c]) continue;
          const bx = x + c;
          const by = y + r;
          if (bx < 0 || bx >= COLS || by >= ROWS) return true;
          if (by >= 0 && this.board[by][bx]) return true;
        }
      }
      return false;
    }

    _isGrounded() {
      if (!this.current) return false;
      return this.collides(this.getMatrix(), this.current.x, this.current.y + 1);
    }

    _noteGroundedMove() {
      if (this._isGrounded() && this.lockResets < MAX_LOCK_RESETS) {
        this.lockTimer = 0;
        this.lockResets++;
      }
    }

    move(dx) {
      if (this.status !== 'playing' || !this.current) return false;
      if (this.collides(this.getMatrix(), this.current.x + dx, this.current.y)) return false;
      this.current.x += dx;
      this.lastMoveRotate = false;
      this._noteGroundedMove();
      return true;
    }

    rotate(direction) {
      if (this.status !== 'playing' || !this.current || this.current.type === 'O') return false;
      const dir = direction < 0 ? -1 : 1;
      const type = this.current.type;
      const from = this.current.rotation;
      const to = (from + (dir > 0 ? 1 : 3)) % 4;
      const matrix = ROTATIONS[type][to];
      const kicks = getKicks(type, from, to, dir);
      for (let i = 0; i < kicks.length; i++) {
        const nx = this.current.x + kicks[i][0];
        const ny = this.current.y + kicks[i][1];
        if (!this.collides(matrix, nx, ny)) {
          this.current.rotation = to;
          this.current.x = nx;
          this.current.y = ny;
          this.lastMoveRotate = true;
          this.lastKick = i;
          this._noteGroundedMove();
          return true;
        }
      }
      return false;
    }

    softDrop() {
      if (this.status !== 'playing' || !this.current) return 0;
      if (!this.collides(this.getMatrix(), this.current.x, this.current.y + 1)) {
        this.current.y++;
        this.score++;
        this.lastMoveRotate = false;
        this.lockTimer = 0;
        this.gravityAcc = 0;
        return 1;
      }
      this.lockPiece();
      return 0;
    }

    hardDrop() {
      if (this.status !== 'playing' || !this.current) return 0;
      const distance = this.ghostY() - this.current.y;
      this.current.y += distance;
      this.score += distance * 2;
      this.lastMoveRotate = false;
      this.lockPiece();
      return distance;
    }

    ghostY() {
      if (!this.current) return 0;
      const matrix = this.getMatrix();
      let gy = this.current.y;
      while (!this.collides(matrix, this.current.x, gy + 1)) gy++;
      return gy;
    }

    dropInterval() {
      if (this.mode === 'zen') return 1050;
      return Math.max(65, Math.round(800 * Math.pow(0.86, this.level - 1)));
    }

    tick(dt) {
      if (this.status !== 'playing' || !(dt > 0)) return;
      this.elapsedMs += dt;
      const limit = this.config.durationMs;
      if (limit !== null && this.elapsedMs >= limit) {
        this.elapsedMs = limit;
        this._finish('time');
        return;
      }
      if (!this.current) return;
      if (this._isGrounded()) {
        this.lockTimer += dt;
        if (this.lockTimer >= LOCK_DELAY) this.lockPiece();
        return;
      }
      this.gravityAcc += dt;
      const interval = this.dropInterval();
      let guard = 0;
      while (this.gravityAcc >= interval && this.status === 'playing' && guard < 200) {
        this.gravityAcc -= interval;
        guard++;
        if (this.collides(this.getMatrix(), this.current.x, this.current.y + 1)) break;
        this.current.y++;
        this.lockTimer = 0;
        if (this._isGrounded()) break;
      }
      // Large irregular frame gaps should not cause an unbounded burst next tick.
      if (this.gravityAcc > interval * 2) this.gravityAcc = interval;
    }

    tryHold() {
      if (this.status !== 'playing' || !this.current || !this.canHoldPiece()) return false;
      const outgoing = this.current.type;
      this.events.push({ type: 'hold' });
      if (this.hold === null) {
        this.hold = outgoing;
        this._spawn();
      } else {
        const incoming = this.hold;
        this.hold = outgoing;
        this._spawn(incoming);
      }
      this.holdUsed = true;
      return true;
    }

    canHoldPiece() {
      return this.status === 'playing' && !!this.current && !this.holdUsed;
    }

    _detectTSpin(piece) {
      if (piece.type !== 'T' || !this.lastMoveRotate) return null;
      const { x, y, rotation } = piece;
      let frontA, frontB, backA, backB;
      if (rotation === 0) {
        frontA = [x, y]; frontB = [x + 2, y]; backA = [x, y + 2]; backB = [x + 2, y + 2];
      } else if (rotation === 1) {
        frontA = [x + 2, y]; frontB = [x + 2, y + 2]; backA = [x, y]; backB = [x, y + 2];
      } else if (rotation === 2) {
        frontA = [x, y + 2]; frontB = [x + 2, y + 2]; backA = [x, y]; backB = [x + 2, y];
      } else {
        frontA = [x, y]; frontB = [x, y + 2]; backA = [x + 2, y]; backB = [x + 2, y + 2];
      }
      const occupied = ([cx, cy]) => cx < 0 || cx >= COLS || cy < 0 || cy >= ROWS || !!this.board[cy][cx];
      const total = occupied(frontA) + occupied(frontB) + occupied(backA) + occupied(backB);
      if (total < 3) return null;
      if (occupied(frontA) && occupied(frontB)) return 'full';
      return this.lastKick === 4 ? 'full' : 'mini';
    }

    lockPiece() {
      if (this.status !== 'playing' || !this.current) return null;
      const piece = this.current;
      const matrix = this.getMatrix();
      const tspin = this._detectTSpin(piece);
      let aboveTop = false;
      for (let r = 0; r < matrix.length; r++) {
        for (let c = 0; c < matrix[r].length; c++) {
          if (!matrix[r][c]) continue;
          const by = piece.y + r;
          const bx = piece.x + c;
          if (by < 0) aboveTop = true;
          else this.board[by][bx] = piece.type;
        }
      }
      this.current = null;
      this.pieces++;
      const fullRows = [];
      for (let r = 0; r < ROWS; r++) if (this.board[r].every(Boolean)) fullRows.push(r);
      const cleared = fullRows.length;
      const levelBefore = this.level;

      let base = 0;
      let label = '';
      const names = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS'];
      if (tspin === 'full') {
        base = [400, 800, 1200, 1600][cleared];
        label = 'T-SPIN' + (cleared ? ' ' + names[cleared] : '');
        this.tspins++;
      } else if (tspin === 'mini') {
        base = [100, 200, 400, 600][Math.min(cleared, 3)];
        label = 'MINI T-SPIN' + (cleared ? ' ' + names[cleared] : '');
        this.tspins++;
      } else if (cleared > 0) {
        base = [0, 100, 300, 500, 800][cleared];
        label = names[cleared];
      }

      // Scoring uses the level that was active before this placement.
      let points = base * levelBefore;
      const difficult = (tspin === 'full' && cleared > 0) || (cleared === 4 && tspin === null);
      let b2bApplied = false;
      if (difficult) {
        if (this.b2b) {
          points = Math.floor(points * 1.5);
          b2bApplied = true;
        }
        this.b2b = true;
        if (cleared === 4 && tspin === null) this.tetrises++;
      } else if (cleared > 0) {
        this.b2b = false;
      }
      if (cleared > 0) {
        this.combo++;
        if (this.combo > 1) points += 50 * (this.combo - 1) * levelBefore;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      } else {
        this.combo = 0;
      }
      if (b2bApplied) label = 'B2B ' + label;

      let perfect = false;
      if (cleared > 0) {
        this.board = this.board.filter((row) => !row.every(Boolean));
        while (this.board.length < ROWS) this.board.unshift(Array(COLS).fill(null));
        perfect = this.board.every((row) => row.every((cell) => !cell));
        if (perfect) {
          points += [0, 800, 1200, 1800, 2000][cleared] * levelBefore;
          label += (label ? ' · ' : '') + 'PERFECT CLEAR';
        }
        this.lines += cleared;
        if (this.mode !== 'zen') this.level = Math.floor(this.lines / 10) + 1;
      }
      this.score += points;

      const result = {
        cleared, rows: fullRows, tspin, label, points, levelBefore,
        difficult, b2b: b2bApplied, perfect, combo: this.combo, score: this.score
      };
      this.lastResult = result;
      this.events.push({ type: 'lock', result });
      if (label) this.events.push({ type: 'clear', lines: cleared, rows: fullRows, label, points, tspin, perfect });

      if (aboveTop) {
        this._finish('topout');
        return result;
      }
      if (this.config.goalLines !== null && this.lines >= this.config.goalLines) {
        this._finish('goal');
        return result;
      }
      this.holdUsed = false;
      this._spawn();
      return result;
    }

    _finish(reason) {
      if (this.status !== 'playing') return;
      this.status = 'over';
      this.finishReason = reason;
      this.current = null;
      this.gravityAcc = 0;
      this.lockTimer = 0;
      this.summary = {
        mode: this.mode,
        score: this.score,
        lines: this.lines,
        level: this.level,
        elapsedMs: Math.round(this.elapsedMs),
        pieces: this.pieces,
        maxCombo: this.maxCombo,
        tspins: this.tspins,
        tetrises: this.tetrises,
        reason
      };
      this.events.push({ type: 'finish', summary: this.summary });
    }
  }

  root.TetrisCore = {
    Engine, Tetris: Engine, MODES, COLS, ROWS, TYPE_ORDER, QUEUE_SIZE, PREVIEW_COUNT,
    BASE_SHAPES, ROTATIONS, COLORS, rotateCW, cellsOf,
    LOCK_DELAY, MAX_LOCK_RESETS, JLSTZ_KICKS, I_KICKS, getKicks,
    createSeededRandom, hashSeed, dailySeed
  };
})(typeof window !== 'undefined' ? window : globalThis);
