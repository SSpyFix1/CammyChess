// CammyChess rules engine: board representation, legal move generation,
// SAN/FEN/PGN handling and game-end detection. Uses a 0x88 board where
// index 0 is a8 and index 119 is h1.

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FILES = 'abcdefgh';

export const FLAG = { NORMAL: 0, CAPTURE: 1, BIG_PAWN: 2, EP: 4, PROMO: 8, KSIDE: 16, QSIDE: 32 };
const N_OFF = [-33, -31, -18, -14, 14, 18, 31, 33];
const B_OFF = [-17, -15, 15, 17];
const R_OFF = [-16, -1, 1, 16];
const K_OFF = [-17, -16, -15, -1, 1, 15, 16, 17];
const WK = 1, WQ = 2, BK = 4, BQ = 8;
const A1 = 112, H1 = 119, A8 = 0, H8 = 7, E1 = 116, E8 = 4;

export function sqName(i) { return FILES[i & 7] + (8 - (i >> 4)); }
export function sqIndex(s) { return (8 - parseInt(s[1], 10)) * 16 + FILES.indexOf(s[0]); }
export function colorOf(p) { return p === p.toUpperCase() ? 'w' : 'b'; }
const isWhite = (p) => p >= 'A' && p <= 'Z';

function mk(from, to, piece, captured, promo, flags) {
  return { from, to, piece, captured: captured || null, promo: promo || null, flags };
}

export class Chess {
  constructor(fen = START_FEN) {
    this.load(fen);
  }

  // ---------- setup ----------
  load(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) throw new Error('Invalid FEN: ' + fen);
    const rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('Invalid FEN board: ' + fen);
    this.board = new Array(128).fill(null);
    this.kings = { w: -1, b: -1 };
    for (let r = 0; r < 8; r++) {
      let f = 0;
      for (const ch of rows[r]) {
        if (/\d/.test(ch)) { f += parseInt(ch, 10); continue; }
        if (!/[pnbrqkPNBRQK]/.test(ch)) throw new Error('Invalid FEN piece: ' + ch);
        if (f > 7) throw new Error('Invalid FEN row: ' + rows[r]);
        const sq = r * 16 + f;
        this.board[sq] = ch;
        if (ch === 'K') this.kings.w = sq;
        if (ch === 'k') this.kings.b = sq;
        f++;
      }
      if (f !== 8) throw new Error('Invalid FEN row length: ' + rows[r]);
    }
    if (this.kings.w < 0 || this.kings.b < 0) throw new Error('FEN must contain both kings');
    this.turn = parts[1] === 'b' ? 'b' : 'w';
    this.castling = 0;
    if (parts[2].includes('K') && this.board[E1] === 'K' && this.board[H1] === 'R') this.castling |= WK;
    if (parts[2].includes('Q') && this.board[E1] === 'K' && this.board[A1] === 'R') this.castling |= WQ;
    if (parts[2].includes('k') && this.board[E8] === 'k' && this.board[H8] === 'r') this.castling |= BK;
    if (parts[2].includes('q') && this.board[E8] === 'k' && this.board[A8] === 'r') this.castling |= BQ;
    this.ep = parts[3] && parts[3] !== '-' ? sqIndex(parts[3]) : -1;
    this.half = parseInt(parts[4] || '0', 10) || 0;
    this.full = parseInt(parts[5] || '1', 10) || 1;
    this._hist = [];
    this._sanHist = [];
    this._startFen = this.fen();
    this._keys = [this._posKey()];
    this.header = {};
    return true;
  }

  reset() { this.load(START_FEN); }
  clone() {
    const c = new Chess(this._startFen);
    for (const m of this._hist) c._applyPublic(m.m);
    c.header = { ...this.header };
    return c;
  }
  startFen() { return this._startFen; }

  fen() {
    let s = '';
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.board[r * 16 + f];
        if (!p) { empty++; continue; }
        if (empty) { s += empty; empty = 0; }
        s += p;
      }
      if (empty) s += empty;
      if (r < 7) s += '/';
    }
    let c = '';
    if (this.castling & WK) c += 'K';
    if (this.castling & WQ) c += 'Q';
    if (this.castling & BK) c += 'k';
    if (this.castling & BQ) c += 'q';
    return `${s} ${this.turn} ${c || '-'} ${this.ep >= 0 ? sqName(this.ep) : '-'} ${this.half} ${this.full}`;
  }

  _posKey() {
    // Position identity for repetition: board, side, castling, and ep only if a capture is possible.
    const f = this.fen().split(' ');
    let ep = '-';
    if (this.ep >= 0) {
      const pawn = this.turn === 'w' ? 'P' : 'p';
      const back = this.turn === 'w' ? 16 : -16;
      for (const d of [-1, 1]) {
        const s = this.ep + back + d;
        if (!(s & 0x88) && this.board[s] === pawn) ep = f[3];
      }
    }
    return `${f[0]} ${f[1]} ${f[2]} ${ep}`;
  }

  get(square) {
    const p = this.board[sqIndex(square)];
    return p ? { type: p.toLowerCase(), color: colorOf(p) } : null;
  }
  put(piece, square) {
    // Used by the board editor. piece = {type,color} or null
    const sq = sqIndex(square);
    this.board[sq] = piece ? (piece.color === 'w' ? piece.type.toUpperCase() : piece.type) : null;
  }

  boardArray() {
    const out = [];
    for (let r = 0; r < 8; r++) {
      const row = [];
      for (let f = 0; f < 8; f++) {
        const p = this.board[r * 16 + f];
        row.push(p ? { type: p.toLowerCase(), color: colorOf(p), square: FILES[f] + (8 - r) } : null);
      }
      out.push(row);
    }
    return out;
  }

  // ---------- attack detection ----------
  _attacked(sq, by) {
    const b = this.board;
    if (by === 'w') {
      if (!((sq + 15) & 0x88) && b[sq + 15] === 'P') return true;
      if (!((sq + 17) & 0x88) && b[sq + 17] === 'P') return true;
    } else {
      if (!((sq - 15) & 0x88) && b[sq - 15] === 'p') return true;
      if (!((sq - 17) & 0x88) && b[sq - 17] === 'p') return true;
    }
    const N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k';
    const B = by === 'w' ? 'B' : 'b', R = by === 'w' ? 'R' : 'r', Q = by === 'w' ? 'Q' : 'q';
    for (const o of N_OFF) { const s = sq + o; if (!(s & 0x88) && b[s] === N) return true; }
    for (const o of K_OFF) { const s = sq + o; if (!(s & 0x88) && b[s] === K) return true; }
    for (const o of B_OFF) {
      let s = sq + o;
      while (!(s & 0x88)) { const p = b[s]; if (p) { if (p === B || p === Q) return true; break; } s += o; }
    }
    for (const o of R_OFF) {
      let s = sq + o;
      while (!(s & 0x88)) { const p = b[s]; if (p) { if (p === R || p === Q) return true; break; } s += o; }
    }
    return false;
  }

  _inCheck(color = this.turn) {
    return this._attacked(this.kings[color], color === 'w' ? 'b' : 'w');
  }

  // ---------- move generation ----------
  _addPawn(moves, from, to, piece, captured, flags) {
    const r = to >> 4;
    if (r === 0 || r === 7) {
      for (const pr of ['q', 'r', 'b', 'n']) moves.push(mk(from, to, piece, captured, pr, flags | FLAG.PROMO));
    } else moves.push(mk(from, to, piece, captured, null, flags));
  }

  _pseudo(capturesOnly = false) {
    const moves = [];
    const us = this.turn, b = this.board;
    const white = us === 'w';
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const p = b[sq];
      if (!p || isWhite(p) !== white) continue;
      const t = p.toLowerCase();
      if (t === 'p') {
        const dir = white ? -16 : 16;
        const startRow = white ? 6 : 1;
        const promoRow = white ? 0 : 7;
        const to = sq + dir;
        if (!(to & 0x88) && !b[to] && (!capturesOnly || (to >> 4) === promoRow)) {
          this._addPawn(moves, sq, to, p, null, 0);
          if (!capturesOnly && (sq >> 4) === startRow && !b[to + dir]) moves.push(mk(sq, to + dir, p, null, null, FLAG.BIG_PAWN));
        }
        for (const d of [dir - 1, dir + 1]) {
          const c = sq + d;
          if (c & 0x88) continue;
          if (b[c] && isWhite(b[c]) !== white) this._addPawn(moves, sq, c, p, b[c], FLAG.CAPTURE);
          else if (c === this.ep) moves.push(mk(sq, c, p, white ? 'p' : 'P', null, FLAG.EP | FLAG.CAPTURE));
        }
      } else {
        const offs = t === 'n' ? N_OFF : t === 'b' ? B_OFF : t === 'r' ? R_OFF : K_OFF;
        const slide = t === 'b' || t === 'r' || t === 'q';
        for (const o of offs) {
          let s = sq + o;
          while (!(s & 0x88)) {
            const q = b[s];
            if (q) {
              if (isWhite(q) !== white) moves.push(mk(sq, s, p, q, null, FLAG.CAPTURE));
              break;
            }
            if (!capturesOnly) moves.push(mk(sq, s, p, null, null, 0));
            if (!slide) break;
            s += o;
          }
        }
      }
    }
    if (!capturesOnly) {
      const them = white ? 'b' : 'w';
      if (white) {
        if ((this.castling & WK) && !b[E1 + 1] && !b[E1 + 2] && !this._attacked(E1, them) && !this._attacked(E1 + 1, them) && !this._attacked(E1 + 2, them))
          moves.push(mk(E1, E1 + 2, 'K', null, null, FLAG.KSIDE));
        if ((this.castling & WQ) && !b[E1 - 1] && !b[E1 - 2] && !b[E1 - 3] && !this._attacked(E1, them) && !this._attacked(E1 - 1, them) && !this._attacked(E1 - 2, them))
          moves.push(mk(E1, E1 - 2, 'K', null, null, FLAG.QSIDE));
      } else {
        if ((this.castling & BK) && !b[E8 + 1] && !b[E8 + 2] && !this._attacked(E8, them) && !this._attacked(E8 + 1, them) && !this._attacked(E8 + 2, them))
          moves.push(mk(E8, E8 + 2, 'k', null, null, FLAG.KSIDE));
        if ((this.castling & BQ) && !b[E8 - 1] && !b[E8 - 2] && !b[E8 - 3] && !this._attacked(E8, them) && !this._attacked(E8 - 1, them) && !this._attacked(E8 - 2, them))
          moves.push(mk(E8, E8 - 2, 'k', null, null, FLAG.QSIDE));
      }
    }
    return moves;
  }

  _legal(capturesOnly = false) {
    const us = this.turn;
    const out = [];
    for (const m of this._pseudo(capturesOnly)) {
      this._make(m);
      if (!this._inCheck(us)) out.push(m);
      this._unmake();
    }
    return out;
  }

  _make(m) {
    const b = this.board, us = this.turn;
    const white = us === 'w';
    this._hist.push({ m, castling: this.castling, ep: this.ep, half: this.half, full: this.full });
    b[m.to] = m.promo ? (white ? m.promo.toUpperCase() : m.promo) : m.piece;
    b[m.from] = null;
    if (m.flags & FLAG.EP) b[white ? m.to + 16 : m.to - 16] = null;
    if (m.flags & FLAG.KSIDE) { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = null; }
    if (m.flags & FLAG.QSIDE) { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = null; }
    const t = m.piece.toLowerCase();
    if (t === 'k') {
      this.kings[us] = m.to;
      this.castling &= white ? ~(WK | WQ) : ~(BK | BQ);
    }
    if (this.castling) {
      for (const s of [m.from, m.to]) {
        if (s === H1) this.castling &= ~WK;
        else if (s === A1) this.castling &= ~WQ;
        else if (s === H8) this.castling &= ~BK;
        else if (s === A8) this.castling &= ~BQ;
      }
    }
    this.ep = (m.flags & FLAG.BIG_PAWN) ? (m.from + m.to) >> 1 : -1;
    this.half = (t === 'p' || m.captured) ? 0 : this.half + 1;
    if (!white) this.full++;
    this.turn = white ? 'b' : 'w';
  }

  _unmake() {
    const h = this._hist.pop();
    const m = h.m, b = this.board;
    this.turn = this.turn === 'w' ? 'b' : 'w';
    const us = this.turn, white = us === 'w';
    this.castling = h.castling; this.ep = h.ep; this.half = h.half; this.full = h.full;
    b[m.from] = m.piece;
    if (m.flags & FLAG.EP) { b[m.to] = null; b[white ? m.to + 16 : m.to - 16] = m.captured; }
    else b[m.to] = m.captured;
    if (m.flags & FLAG.KSIDE) { b[m.to + 1] = b[m.to - 1]; b[m.to - 1] = null; }
    if (m.flags & FLAG.QSIDE) { b[m.to - 2] = b[m.to + 1]; b[m.to + 1] = null; }
    if (m.piece === 'K' || m.piece === 'k') this.kings[us] = m.from;
    return m;
  }

  _makeNull() {
    this._hist.push({ m: null, castling: this.castling, ep: this.ep, half: this.half, full: this.full });
    this.ep = -1;
    this.turn = this.turn === 'w' ? 'b' : 'w';
  }
  _unmakeNull() {
    const h = this._hist.pop();
    this.ep = h.ep; this.castling = h.castling; this.half = h.half; this.full = h.full;
    this.turn = this.turn === 'w' ? 'b' : 'w';
  }

  // ---------- SAN ----------
  _san(m, legal) {
    let s;
    if (m.flags & FLAG.KSIDE) s = 'O-O';
    else if (m.flags & FLAG.QSIDE) s = 'O-O-O';
    else {
      const t = m.piece.toLowerCase();
      s = '';
      if (t === 'p') {
        if (m.flags & FLAG.CAPTURE) s += FILES[m.from & 7] + 'x';
        s += sqName(m.to);
        if (m.promo) s += '=' + m.promo.toUpperCase();
      } else {
        s += t.toUpperCase();
        const others = legal.filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
        if (others.length) {
          const sameFile = others.some((o) => (o.from & 7) === (m.from & 7));
          const sameRank = others.some((o) => (o.from >> 4) === (m.from >> 4));
          if (!sameFile) s += FILES[m.from & 7];
          else if (!sameRank) s += 8 - (m.from >> 4);
          else s += sqName(m.from);
        }
        if (m.flags & FLAG.CAPTURE) s += 'x';
        s += sqName(m.to);
      }
    }
    this._make(m);
    if (this._inCheck()) s += this._legal().length ? '+' : '#';
    this._unmake();
    return s;
  }

  _toPublic(m, legal) {
    const san = this._san(m, legal);
    return {
      from: sqName(m.from), to: sqName(m.to), color: colorOf(m.piece), piece: m.piece.toLowerCase(),
      captured: m.captured ? m.captured.toLowerCase() : undefined,
      promotion: m.promo || undefined, flags: m.flags, san,
      lan: sqName(m.from) + sqName(m.to) + (m.promo || ''),
    };
  }

  // ---------- public API ----------
  moves(opts = {}) {
    const legal = this._legal();
    let list = legal;
    if (opts.square) { const s = sqIndex(opts.square); list = legal.filter((m) => m.from === s); }
    if (opts.verbose) return list.map((m) => this._toPublic(m, legal));
    return list.map((m) => this._san(m, legal));
  }

  _findMove(input) {
    const legal = this._legal();
    if (typeof input === 'string') {
      const clean = input.replace(/[+#?!]+$/g, '').replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');
      for (const m of legal) {
        const san = this._san(m, legal).replace(/[+#]$/, '');
        if (san === clean || san.replace('=', '') === clean) return { m, legal };
      }
      // allow overly-disambiguated or UCI forms
      const uci = clean.match(/^([a-h][1-8])-?([a-h][1-8])([qrbnQRBN])?$/);
      if (uci) return this._findMove({ from: uci[1], to: uci[2], promotion: uci[3] });
      const loose = clean.match(/^([NBRQK])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([QRBNqrbn]))?$/);
      if (loose) {
        const [, pc, ff, fr, to, pr] = loose;
        const cands = legal.filter((m) =>
          m.piece.toLowerCase() === (pc ? pc.toLowerCase() : 'p') && sqName(m.to) === to &&
          (!ff || sqName(m.from)[0] === ff) && (!fr || sqName(m.from)[1] === fr) &&
          ((m.promo || '') === (pr ? pr.toLowerCase() : '')));
        if (cands.length === 1) return { m: cands[0], legal };
      }
      return null;
    }
    const from = sqIndex(input.from), to = sqIndex(input.to);
    const cands = legal.filter((m) => m.from === from && m.to === to);
    if (!cands.length) return null;
    if (cands.length > 1 || cands[0].promo) {
      const pr = (input.promotion || 'q').toLowerCase();
      const c = cands.find((m) => m.promo === pr);
      return c ? { m: c, legal } : null;
    }
    return { m: cands[0], legal };
  }

  move(input) {
    const found = this._findMove(input);
    if (!found) return null;
    const pub = this._toPublic(found.m, found.legal);
    this._applyPublic(found.m, pub.san);
    return pub;
  }

  _applyPublic(m, san) {
    if (!san) san = this._san(m, this._legal());
    this._make(m);
    this._sanHist.push(san);
    this._keys.push(this._posKey());
  }

  undo() {
    if (!this._hist.length) return null;
    const m = this._unmake();
    const san = this._sanHist.pop();
    this._keys.pop();
    return { from: sqName(m.from), to: sqName(m.to), san, piece: m.piece.toLowerCase(), color: colorOf(m.piece), promotion: m.promo || undefined };
  }

  history(opts = {}) {
    if (!opts.verbose) return this._sanHist.slice();
    // rebuild verbose history from the start position
    const c = new Chess(this._startFen);
    const out = [];
    for (const h of this._hist) {
      const legal = c._legal();
      const m = legal.find((x) => x.from === h.m.from && x.to === h.m.to && x.promo === h.m.promo);
      const pub = c._toPublic(m, legal);
      pub.before = c.fen();
      c._applyPublic(m, pub.san);
      pub.after = c.fen();
      out.push(pub);
    }
    return out;
  }

  inCheck() { return this._inCheck(); }
  isCheckmate() { return this._inCheck() && this._legal().length === 0; }
  isStalemate() { return !this._inCheck() && this._legal().length === 0; }
  isFiftyMoves() { return this.half >= 100; }
  isThreefold() {
    const k = this._keys[this._keys.length - 1];
    let n = 0;
    for (const x of this._keys) if (x === k) n++;
    return n >= 3;
  }
  isInsufficientMaterial() {
    const pieces = [];
    const bishopsColor = [];
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const p = this.board[sq];
      if (!p) continue;
      const t = p.toLowerCase();
      if (t === 'k') continue;
      pieces.push(t);
      if (t === 'b') bishopsColor.push(((sq >> 4) + (sq & 7)) % 2);
    }
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && (pieces[0] === 'n' || pieces[0] === 'b')) return true;
    if (pieces.every((t) => t === 'b') && bishopsColor.every((c) => c === bishopsColor[0])) return true;
    return false;
  }
  isDraw() { return this.isStalemate() || this.isFiftyMoves() || this.isThreefold() || this.isInsufficientMaterial(); }
  isGameOver() { return this._legal().length === 0 || this.isFiftyMoves() || this.isThreefold() || this.isInsufficientMaterial(); }

  gameResult() {
    // returns {result:'1-0'|'0-1'|'1/2-1/2', reason} or null
    if (this.isCheckmate()) return { result: this.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
    if (this.isStalemate()) return { result: '1/2-1/2', reason: 'stalemate' };
    if (this.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'insufficient material' };
    if (this.isThreefold()) return { result: '1/2-1/2', reason: 'threefold repetition' };
    if (this.isFiftyMoves()) return { result: '1/2-1/2', reason: '50-move rule' };
    return null;
  }

  // Validate a position for the board editor. Returns null if OK, otherwise an error string.
  validate() {
    let wk = 0, bk = 0;
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const p = this.board[sq];
      if (p === 'K') { wk++; this.kings.w = sq; }
      if (p === 'k') { bk++; this.kings.b = sq; }
      if ((p === 'P' || p === 'p') && ((sq >> 4) === 0 || (sq >> 4) === 7)) return 'Pawns cannot be on the first or last rank';
    }
    if (wk !== 1 || bk !== 1) return 'Each side needs exactly one king';
    if (this._inCheck(this.turn === 'w' ? 'b' : 'w')) return 'The side not to move is in check';
    return null;
  }

  // ---------- PGN ----------
  pgn(headers = {}) {
    const h = { Event: 'Casual game', Site: 'CammyChess', Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'), White: '?', Black: '?', Result: '*', ...this.header, ...headers };
    if (this._startFen !== START_FEN) { h.SetUp = '1'; h.FEN = this._startFen; }
    let out = Object.entries(h).map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n') + '\n\n';
    const startParts = this._startFen.split(' ');
    let num = parseInt(startParts[5], 10) || 1;
    let side = startParts[1];
    const tokens = [];
    this._sanHist.forEach((san, i) => {
      if (side === 'w') tokens.push(`${num}. ${san}`);
      else { tokens.push(i === 0 ? `${num}... ${san}` : san); num++; }
      side = side === 'w' ? 'b' : 'w';
    });
    tokens.push(h.Result);
    // wrap at ~80 columns
    let line = '', body = '';
    for (const t of tokens) {
      if ((line + ' ' + t).trim().length > 80) { body += line.trim() + '\n'; line = ''; }
      line += ' ' + t;
    }
    body += line.trim();
    return out + body + '\n';
  }

  loadPgn(text) {
    const headers = {};
    text.replace(/\[(\w+)\s+"([^"]*)"\]/g, (_, k, v) => { headers[k] = v; return ''; });
    this.load(headers.FEN || START_FEN);
    this.header = headers;
    let body = text.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
    let prev;
    do { prev = body; body = body.replace(/\([^()]*\)/g, ' '); } while (body !== prev);
    body = body.replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ').replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, ' ');
    const toks = body.split(/\s+/).filter(Boolean);
    for (const t of toks) {
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) continue;
      if (!this.move(t)) throw new Error(`Illegal move in PGN: ${t}`);
    }
    return true;
  }
}
