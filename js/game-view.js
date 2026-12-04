// Shared game screen: board, player bars, clocks, eval bar, captured
// material and move list. Mode controllers drive it.
import { Chess } from './chess.js';
import { Board } from './board.js';
import { pieceUrl } from './pieces.js';
import { settings } from './storage.js';
import { moveSound } from './sound.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fmtClock(ms) {
  if (ms == null) return '';
  ms = Math.max(0, ms);
  const s = ms / 1000;
  if (s < 10) return `0:0${s.toFixed(1)}`;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function fmtEval(score) {
  if (!score) return '0.0';
  if (score.mate !== undefined && score.mate !== null) return score.mate === 0 ? '#' : (score.mate > 0 ? '+M' : '-M') + Math.abs(score.mate);
  const v = score.cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

export function winChance(cp) {
  // probability-like value in [0,1] for White
  const c = Math.max(-2000, Math.min(2000, cp));
  return 1 / (1 + Math.exp(-0.00368208 * c));
}

// ---------- Clock ----------
export class Clock {
  constructor(baseMs, incMs, onFlag, onTick) {
    this.time = { w: baseMs, b: baseMs };
    this.inc = incMs;
    this.running = null;
    this.onFlag = onFlag;
    this.onTick = onTick;
    this._last = 0;
    this._timer = null;
    this._lowWarned = { w: false, b: false };
  }
  start(color) {
    this.stopTimer();
    this.running = color;
    this._last = performance.now();
    this._timer = setInterval(() => this._tick(), 100);
  }
  _tick() {
    if (!this.running) return;
    const now = performance.now();
    this.time[this.running] -= now - this._last;
    this._last = now;
    if (this.time[this.running] <= 0) {
      this.time[this.running] = 0;
      const c = this.running;
      this.stop();
      this.onTick && this.onTick();
      this.onFlag && this.onFlag(c);
      return;
    }
    this.onTick && this.onTick();
  }
  // called after `color` made a move; the first move of the game starts the opponent's clock
  switchAfter(color) {
    if (this.running === color) { this._tick(); this.time[color] += this.inc; }
    this.start(color === 'w' ? 'b' : 'w');
  }
  stopTimer() { if (this._timer) clearInterval(this._timer); this._timer = null; }
  stop() { if (this.running) this._tick(); this.running = null; this.stopTimer(); }
}

// ---------- Game view ----------
export class GameView {
  constructor(root) {
    this.root = root;
    root.innerHTML = `
      <div class="game-layout">
        <div class="board-col">
          <div class="player-bar" data-pos="top"></div>
          <div class="board-row">
            <div class="evalbar hidden"><div class="evalbar-fill"></div><span class="evalbar-label"></span></div>
            <div class="board-holder"><div class="board"></div></div>
          </div>
          <div class="player-bar" data-pos="bottom"></div>
          <div class="board-tools">
            <button class="icon-btn" data-act="first" title="First move">⏮</button>
            <button class="icon-btn" data-act="prev" title="Previous move (←)">◀</button>
            <button class="icon-btn" data-act="next" title="Next move (→)">▶</button>
            <button class="icon-btn" data-act="last" title="Last move">⏭</button>
            <button class="icon-btn" data-act="flip" title="Flip board (F)">⇅</button>
          </div>
        </div>
        <aside class="side-panel"></aside>
      </div>`;
    this.panel = $('.side-panel', root);
    this.evalbar = $('.evalbar', root);
    this.bars = { top: $('[data-pos="top"]', root), bottom: $('[data-pos="bottom"]', root) };
    this.board = new Board($('.board', root), {
      movable: () => (this.ctrl && this.ctrl.movable ? this.ctrl.movable() : null),
      dests: (sq) => this._dests(sq),
      onMove: (f, t, p) => (this.ctrl && this.ctrl.onUserMove ? this.ctrl.onUserMove(f, t, p) : false),
      autoQueen: () => settings().autoQueen,
    });
    root.querySelector('.board-tools').addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'flip') this.flip();
      else this.navigate(act);
    });
    document.addEventListener('keydown', (e) => {
      if (!this.root.offsetParent) return;
      if (e.target.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft') { this.navigate('prev'); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { this.navigate('next'); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { this.navigate('first'); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { this.navigate('last'); e.preventDefault(); }
      else if (e.key === 'f' || e.key === 'F') this.flip();
    });
    this.players = { w: { name: 'White' }, b: { name: 'Black' } };
    this.applySettings();
    this.reset(new Chess());
  }

  applySettings() {
    const s = settings();
    this.board.pieceSet = s.pieceSet;
    this.board.showCoords = s.coords;
    this.board.showLegal = s.legal;
    this.board.animMs = s.anim === 'off' ? 0 : s.anim === 'fast' ? 100 : s.anim === 'slow' ? 300 : 180;
    document.documentElement.dataset.boardTheme = s.boardTheme;
    this.board.setOrientation(this.board.orientation);
    this.evalbar.classList.toggle('disabled', !s.showEvalBar);
  }

  setController(ctrl) {
    if (this.ctrl && this.ctrl.destroy && this.ctrl !== ctrl) this.ctrl.destroy();
    this.ctrl = ctrl;
  }

  // ---- game line state ----
  reset(chess) {
    this.chess = chess;           // the authoritative game
    this.fens = [chess.startFen()];
    this.moves = [];
    const hist = chess.history({ verbose: true });
    for (const m of hist) { this.moves.push(m); this.fens.push(m.after); }
    this.cursor = this.moves.length;
    this.annotations = null;
    this.render();
  }

  isLive() { return this.cursor === this.moves.length; }

  // Apply a move to the live game. Returns the move or null.
  play(input, { sound = true, animate = true } = {}) {
    if (!this.isLive()) { this.cursor = this.moves.length; }
    const before = this.chess.fen();
    const m = this.chess.move(input);
    if (!m) return null;
    m.before = before;
    m.after = this.chess.fen();
    this.moves.push(m);
    this.fens.push(m.after);
    this.cursor = this.moves.length;
    this.render(animate ? m : null);
    if (sound) moveSound(m);
    return m;
  }

  // Remove moves after the cursor (analysis mode branching) and play from there.
  truncateToCursor() {
    if (this.isLive()) return;
    const n = this.moves.length - this.cursor;
    for (let i = 0; i < n; i++) { this.chess.undo(); this.moves.pop(); this.fens.pop(); }
  }

  undo(n = 1) {
    for (let i = 0; i < n && this.moves.length; i++) { this.chess.undo(); this.moves.pop(); this.fens.pop(); }
    this.cursor = this.moves.length;
    this.render();
  }

  viewChess() { return new Chess(this.fens[this.cursor]); }

  navigate(act) {
    const old = this.cursor;
    if (act === 'first') this.cursor = 0;
    else if (act === 'prev') this.cursor = Math.max(0, this.cursor - 1);
    else if (act === 'next') this.cursor = Math.min(this.moves.length, this.cursor + 1);
    else if (act === 'last') this.cursor = this.moves.length;
    else if (typeof act === 'number') this.cursor = Math.max(0, Math.min(this.moves.length, act));
    if (old === this.cursor) return;
    const m = this.cursor === old + 1 ? this.moves[old] : null;
    this.render(m);
    if (m) moveSound(m);
    this.ctrl && this.ctrl.onNavigate && this.ctrl.onNavigate(this.cursor);
  }

  flip() {
    this.board.flip();
    this.renderPlayers();
    this.ctrl && this.ctrl.onFlip && this.ctrl.onFlip();
  }
  setOrientation(c) { this.board.setOrientation(c); this.renderPlayers(); }

  _dests(square) {
    if (!this.ctrl || !this.ctrl.movable || !this.ctrl.movable()) return [];
    const c = this.ctrl.allowBranching ? this.viewChess() : (this.isLive() ? this.chess : null);
    if (!c) return [];
    return c.moves({ square, verbose: true }).map((m) => m.to);
  }

  render(animMove = null) {
    const c = this.viewChess();
    const last = this.moves[this.cursor - 1] || null;
    let check = null;
    if (c.inCheck()) {
      const k = c.kings[c.turn];
      check = 'abcdefgh'[k & 7] + (8 - (k >> 4));
    }
    let animate = null;
    if (animMove) {
      animate = { from: animMove.from, to: animMove.to };
      if (animMove.san.startsWith('O-O')) {
        const r = animMove.to[1];
        animate.rook = animMove.san.startsWith('O-O-O') ? { from: 'a' + r, to: 'd' + r } : { from: 'h' + r, to: 'f' + r };
      }
    }
    this.board.setPosition(c.boardArray(), { lastMove: last, check, animate });
    this.renderPlayers();
    this.renderMoveList();
    this.ctrl && this.ctrl.onRender && this.ctrl.onRender(c);
  }

  // ---- player bars ----
  setPlayers(w, b) { this.players = { w, b }; this.renderPlayers(); }

  _counts(c) {
    const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const row of c.boardArray()) for (const p of row) if (p && p.type !== 'k') count[p.color][p.type]++;
    return count;
  }

  // Captured pieces are measured against this game's own starting position.
  material(c) {
    if (this._baseFen !== this.fens[0]) { this._baseFen = this.fens[0]; this._base = this._counts(new Chess(this.fens[0])); }
    const start = this._base;
    const count = this._counts(c);
    const val = { p: 1, n: 3, b: 3, r: 5, q: 9 };
    const captured = { w: [], b: [] }; // pieces captured BY color
    let diff = 0;
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      const lostB = Math.max(0, start.b[t] - count.b[t]);
      const lostW = Math.max(0, start.w[t] - count.w[t]);
      for (let i = 0; i < lostB; i++) captured.w.push(t);
      for (let i = 0; i < lostW; i++) captured.b.push(t);
      diff += (count.w[t] - count.b[t]) * val[t];
    }
    return { captured, diff };
  }

  renderPlayers() {
    const bottom = this.board.orientation;
    const top = bottom === 'w' ? 'b' : 'w';
    const c = this.viewChess();
    const mat = this.material(c);
    for (const [pos, color] of [['top', top], ['bottom', bottom]]) {
      const p = this.players[color] || {};
      const capturedHtml = mat.captured[color].map((t) => `<img src="${pieceUrl(color === 'w' ? 'b' : 'w', t, settings().pieceSet)}" alt="${t}">`).join('');
      const adv = color === 'w' ? mat.diff : -mat.diff;
      const time = this.clock ? this.clock.time[color] : null;
      const active = this.clock && this.clock.running === color;
      const toMove = c.turn === color && !this.gameOver;
      this.bars[pos].innerHTML = `
        <div class="pb-avatar">${esc(p.avatar || (color === 'w' ? '♔' : '♚'))}</div>
        <div class="pb-info">
          <div class="pb-name">${esc(p.name || (color === 'w' ? 'White' : 'Black'))} ${p.rating ? `<span class="pb-rating">(${esc(p.rating)})</span>` : ''} ${toMove && !this.clock ? '<span class="pb-turn">●</span>' : ''}</div>
          <div class="pb-captured">${capturedHtml}${adv > 0 ? `<span class="pb-adv">+${adv}</span>` : ''}</div>
        </div>
        ${time != null ? `<div class="pb-clock ${active ? 'active' : ''} ${time < 20000 ? 'low' : ''}">${fmtClock(time)}</div>` : ''}`;
    }
  }

  // ---- eval bar ----
  showEval(score) {
    if (!score) { this.evalbar.classList.add('hidden'); return; }
    this.evalbar.classList.remove('hidden');
    const p = score.mate !== undefined && score.mate !== null ? (score.mate > 0 || (score.mate === 0 && score.cp > 0) ? 1 : 0) : winChance(score.cp);
    const fill = this.evalbar.querySelector('.evalbar-fill');
    const pct = Math.round(p * 1000) / 10;
    fill.style.height = pct + '%';
    this.evalbar.classList.toggle('flipped', this.board.orientation === 'b');
    const label = this.evalbar.querySelector('.evalbar-label');
    label.textContent = fmtEval(score).replace('+', '');
    label.classList.toggle('dark', p < 0.5);
  }
  hideEval() { this.evalbar.classList.add('hidden'); }

  // ---- move list ----
  setMoveListEl(el) { this.moveListEl = el; this.renderMoveList(); }

  renderMoveList() {
    const el = this.moveListEl;
    if (!el || !el.isConnected) return;
    const startFen = this.fens[0].split(' ');
    let num = parseInt(startFen[5], 10) || 1;
    let side = startFen[1];
    let html = '';
    const ann = this.annotations;
    this.moves.forEach((m, i) => {
      if (side === 'w' || i === 0) html += `<div class="ml-num">${num}.</div>`;
      if (i === 0 && side === 'b') html += `<div class="ml-move empty">…</div>`;
      const a = ann && ann[i];
      const icon = a ? `<span class="cls cls-${a.cls}" title="${esc(a.label)}">${a.icon}</span>` : '';
      html += `<div class="ml-move ${i + 1 === this.cursor ? 'current' : ''}" data-ply="${i + 1}">${icon}${esc(m.san)}</div>`;
      if (side === 'b') num++;
      side = side === 'w' ? 'b' : 'w';
    });
    if (!this.moves.length) html = '<div class="ml-empty">No moves yet</div>';
    el.innerHTML = html;
    if (!el._wired) {
      el._wired = true;
      el.addEventListener('click', (e) => {
        const ply = e.target.closest('[data-ply]')?.dataset.ply;
        if (ply) this.navigate(parseInt(ply, 10));
      });
    }
    const cur = el.querySelector('.current');
    if (cur) {
      const top = cur.offsetTop - el.offsetTop;
      if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - 30) el.scrollTop = top - el.clientHeight / 2;
    } else if (this.cursor === this.moves.length) el.scrollTop = el.scrollHeight;
  }

  // ---- clocks ----
  setClock(clock) {
    if (this.clock) this.clock.stop();
    this.clock = clock;
    if (clock) clock.onTick = () => this.renderClocksOnly();
    this.renderPlayers();
  }
  renderClocksOnly() {
    if (!this.clock) return;
    const bottom = this.board.orientation;
    for (const [pos, color] of [['top', bottom === 'w' ? 'b' : 'w'], ['bottom', bottom]]) {
      const el = this.bars[pos].querySelector('.pb-clock');
      if (!el) { this.renderPlayers(); return; }
      const t = this.clock.time[color];
      el.textContent = fmtClock(t);
      el.classList.toggle('active', this.clock.running === color);
      el.classList.toggle('low', t < 20000);
    }
  }

  // Build a PGN of the current game.
  pgn(headers = {}) { return this.chess.pgn(headers); }
}
