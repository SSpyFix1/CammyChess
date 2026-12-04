// Interactive chessboard: rendering, drag & drop, click-to-move,
// promotion picker, right-click arrows/highlights and move animation.
import { pieceUrl } from './pieces.js';

const FILES = 'abcdefgh';

export class Board {
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;
    this.orientation = 'w';
    this.position = [];
    this.selected = null;
    this.lastMove = null;
    this.check = null;
    this.userShapes = [];
    this.autoShapes = [];
    this.marks = {};
    this.pieceSet = opts.pieceSet || 'geo';
    this.showCoords = true;
    this.showLegal = true;
    this.animMs = 180;
    this._build();
  }

  _build() {
    this.el.classList.add('cc-board');
    this.el.innerHTML = `
      <div class="sq-layer"></div>
      <div class="coord-layer"></div>
      <div class="hint-layer"></div>
      <div class="piece-layer"></div>
      <svg class="arrow-layer" viewBox="0 0 800 800" preserveAspectRatio="none">
        <defs>
          ${['g', 'r', 'b', 'y', 'e'].map((c) => `<marker id="ah-${c}" markerWidth="4" markerHeight="4" refX="2.05" refY="2" orient="auto"><path d="M0,0 V4 L3,2 Z" class="ah-${c}"/></marker>`).join('')}
        </defs>
        <g class="arrows"></g>
      </svg>
      <div class="promo-layer hidden"></div>`;
    this.sqLayer = this.el.querySelector('.sq-layer');
    this.coordLayer = this.el.querySelector('.coord-layer');
    this.hintLayer = this.el.querySelector('.hint-layer');
    this.pieceLayer = this.el.querySelector('.piece-layer');
    this.arrowG = this.el.querySelector('.arrows');
    this.promoLayer = this.el.querySelector('.promo-layer');
    for (let i = 0; i < 64; i++) {
      const d = document.createElement('div');
      d.className = 'sq';
      this.sqLayer.appendChild(d);
    }
    this.el.addEventListener('pointerdown', (e) => this._down(e));
    window.addEventListener('pointermove', (e) => this._move(e));
    window.addEventListener('pointerup', (e) => this._up(e));
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this._paintSquares();
  }

  // ---------- geometry ----------
  _xy(square) {
    const f = FILES.indexOf(square[0]), r = parseInt(square[1], 10);
    return this.orientation === 'w' ? [f, 8 - r] : [7 - f, r - 1];
  }
  _squareAt(clientX, clientY) {
    const rect = this.el.getBoundingClientRect();
    const col = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const row = Math.floor(((clientY - rect.top) / rect.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return this.orientation === 'w' ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
  }
  _pos(el, square) {
    const [x, y] = this._xy(square);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  // ---------- rendering ----------
  setOrientation(c) { this.orientation = c; this._paintSquares(); this._renderPieces(); this._renderShapes(); }
  flip() { this.setOrientation(this.orientation === 'w' ? 'b' : 'w'); }
  setPieceSet(s) { this.pieceSet = s; this._renderPieces(); }

  _paintSquares() {
    const sqs = this.sqLayer.children;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const d = sqs[row * 8 + col];
        const square = this.orientation === 'w' ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
        d.dataset.square = square;
        d.className = 'sq ' + ((row + col) % 2 ? 'dark' : 'light');
        if (this.lastMove && (square === this.lastMove.from || square === this.lastMove.to)) d.classList.add('last');
        if (this.selected === square) d.classList.add('selected');
        if (this.check === square) d.classList.add('check');
        if (this.marks[square]) d.classList.add('mark-' + this.marks[square]);
      }
    }
    // coordinates
    let html = '';
    if (this.showCoords) {
      for (let i = 0; i < 8; i++) {
        const file = this.orientation === 'w' ? FILES[i] : FILES[7 - i];
        const rank = this.orientation === 'w' ? 8 - i : i + 1;
        html += `<span class="coord file ${i % 2 ? 'on-light' : 'on-dark'}" style="left:${i * 12.5}%">${file}</span>`;
        html += `<span class="coord rank ${i % 2 ? 'on-dark' : 'on-light'}" style="top:${i * 12.5}%">${rank}</span>`;
      }
    }
    this.coordLayer.innerHTML = html;
  }

  // board: 8x8 array (rank 8 first) of {type,color} | null
  setPosition(board, { lastMove = null, check = null, animate = null } = {}) {
    this.position = board;
    this.lastMove = lastMove;
    this.check = check;
    this.selected = null;
    this._hideHints();
    this._paintSquares();
    this._renderPieces(animate);
  }

  _pieceAt(square) {
    const f = FILES.indexOf(square[0]), r = parseInt(square[1], 10);
    return this.position[8 - r] ? this.position[8 - r][f] : null;
  }

  _renderPieces(animate = null) {
    this.pieceLayer.innerHTML = '';
    this.pieceEls = {};
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const p = this.position[r] && this.position[r][f];
        if (!p) continue;
        const square = FILES[f] + (8 - r);
        const el = document.createElement('div');
        el.className = 'piece';
        el.style.backgroundImage = `url("${pieceUrl(p.color, p.type, this.pieceSet)}")`;
        el.dataset.square = square;
        this.pieceEls[square] = el;
        let from = null;
        if (animate && this.animMs) {
          if (square === animate.to) from = animate.from;
          if (animate.rook && square === animate.rook.to) from = animate.rook.from;
        }
        if (from) {
          this._pos(el, from);
          el.style.transition = 'none';
          this.pieceLayer.appendChild(el);
          void el.offsetWidth;
          el.style.transition = `transform ${this.animMs}ms ease`;
          this._pos(el, square);
          setTimeout(() => { el.style.transition = ''; }, this.animMs + 20);
        } else {
          this._pos(el, square);
          this.pieceLayer.appendChild(el);
        }
      }
    }
  }

  _showHints(square) {
    this._hideHints();
    if (!this.showLegal || !this.opts.dests) return;
    const dests = this.opts.dests(square);
    for (const d of dests) {
      const h = document.createElement('div');
      h.className = 'hint ' + (this._pieceAt(d) ? 'capture' : 'dot');
      this._pos(h, d);
      this.hintLayer.appendChild(h);
    }
  }
  _hideHints() { this.hintLayer.innerHTML = ''; }

  _select(square) {
    this.selected = square;
    this._paintSquares();
    if (square) this._showHints(square); else this._hideHints();
  }

  // ---------- interaction ----------
  _canPick(square) {
    const p = this._pieceAt(square);
    if (!p || !this.opts.movable) return false;
    const c = this.opts.movable();
    return c === 'both' || c === p.color;
  }

  _down(e) {
    if (e.button === 2) {
      this._drawStart = this._squareAt(e.clientX, e.clientY);
      return;
    }
    if (e.button !== 0) return;
    if (!this.promoLayer.classList.contains('hidden')) return;
    const square = this._squareAt(e.clientX, e.clientY);
    if (!square) return;
    if (this.userShapes.length || Object.keys(this.marks).length) {
      this.userShapes = []; this.marks = {}; this._renderShapes(); this._paintSquares();
    }
    if (this.selected && this.selected !== square) {
      const dests = this.opts.dests ? this.opts.dests(this.selected) : [];
      if (dests.includes(square)) {
        this._tryMove(this.selected, square);
        return;
      }
    }
    if (this._canPick(square)) {
      e.preventDefault();
      const wasSelected = this.selected === square;
      this._select(square);
      const el = this.pieceEls[square];
      if (el) {
        const rect = this.el.getBoundingClientRect();
        this.drag = { square, el, rect, started: false, startX: e.clientX, startY: e.clientY, wasSelected };
      }
    } else {
      this._select(null);
    }
  }

  _move(e) {
    if (!this.drag) return;
    const d = this.drag;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return;
      d.started = true;
      d.el.classList.add('dragging');
    }
    const size = d.rect.width / 8;
    const x = e.clientX - d.rect.left - size / 2;
    const y = e.clientY - d.rect.top - size / 2;
    d.el.style.transform = `translate(${x}px, ${y}px)`;
    const over = this._squareAt(e.clientX, e.clientY);
    for (const s of this.sqLayer.children) s.classList.toggle('drag-over', s.dataset.square === over);
  }

  _up(e) {
    if (e.button === 2 && this._drawStart !== undefined) {
      const end = this._squareAt(e.clientX, e.clientY);
      const start = this._drawStart;
      this._drawStart = undefined;
      if (!start || !end) return;
      const color = e.shiftKey ? 'r' : e.altKey ? 'b' : e.ctrlKey ? 'y' : 'g';
      if (start === end) {
        if (this.marks[start] === color) delete this.marks[start]; else this.marks[start] = color;
        this._paintSquares();
      } else {
        const i = this.userShapes.findIndex((s) => s.from === start && s.to === end);
        if (i >= 0) this.userShapes.splice(i, 1); else this.userShapes.push({ from: start, to: end, color });
        this._renderShapes();
      }
      return;
    }
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    for (const s of this.sqLayer.children) s.classList.remove('drag-over');
    if (!d.started) {
      if (d.wasSelected) this._select(null);
      return;
    }
    d.el.classList.remove('dragging');
    const target = this._squareAt(e.clientX, e.clientY);
    const dests = this.opts.dests ? this.opts.dests(d.square) : [];
    if (target && target !== d.square && dests.includes(target)) {
      this.animMsSaved = this.animMs;
      this._tryMove(d.square, target, true);
    } else {
      this._pos(d.el, d.square);
      if (target !== d.square) this._select(null);
    }
  }

  _tryMove(from, to, dragged = false) {
    const p = this._pieceAt(from);
    const promoRank = p && p.color === 'w' ? '8' : '1';
    if (p && p.type === 'p' && to[1] === promoRank) {
      if (this.opts.autoQueen && this.opts.autoQueen()) return this._commit(from, to, 'q', dragged);
      this._askPromotion(from, to, p.color, dragged);
      return;
    }
    this._commit(from, to, undefined, dragged);
  }

  _commit(from, to, promotion, dragged) {
    this._select(null);
    const saved = this.animMs;
    if (dragged) this.animMs = 0;
    const ok = this.opts.onMove ? this.opts.onMove(from, to, promotion) : false;
    this.animMs = saved;
    if (!ok) this._renderPieces();
  }

  _askPromotion(from, to, color, dragged) {
    const [x] = this._xy(to);
    const top = this._xy(to)[1] === 0;
    const types = ['q', 'n', 'r', 'b'];
    this.promoLayer.innerHTML = types.map((t, i) => `
      <button class="promo-btn" data-type="${t}" style="left:${x * 12.5}%;top:${(top ? i : 7 - i) * 12.5}%;background-image:url('${pieceUrl(color, t, this.pieceSet)}')"></button>`).join('');
    this.promoLayer.classList.remove('hidden');
    const done = (ev) => {
      ev.stopPropagation();
      const t = ev.target.dataset && ev.target.dataset.type;
      this.promoLayer.classList.add('hidden');
      this.promoLayer.innerHTML = '';
      this.promoLayer.removeEventListener('pointerdown', done);
      if (t) this._commit(from, to, t, dragged);
      else { this._select(null); this._renderPieces(); }
    };
    this.promoLayer.addEventListener('pointerdown', done);
  }

  // ---------- arrows ----------
  setAutoShapes(shapes) { this.autoShapes = shapes || []; this._renderShapes(); }
  clearUserShapes() { this.userShapes = []; this.marks = {}; this._renderShapes(); this._paintSquares(); }

  _renderShapes() {
    const center = (sq) => { const [x, y] = this._xy(sq); return [x * 100 + 50, y * 100 + 50]; };
    let html = '';
    for (const s of [...this.autoShapes, ...this.userShapes]) {
      const [x1, y1] = center(s.from);
      const [x2, y2] = center(s.to);
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const shorten = 28;
      const ex = x2 - Math.cos(ang) * shorten, ey = y2 - Math.sin(ang) * shorten;
      const sx = x1 + Math.cos(ang) * 18, sy = y1 + Math.sin(ang) * 18;
      const c = s.color || 'g';
      html += `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" class="arrow arrow-${c}" marker-end="url(#ah-${c})"/>`;
    }
    this.arrowG.innerHTML = html;
  }

  setMarks(marks) { this.marks = marks || {}; this._paintSquares(); }
}
