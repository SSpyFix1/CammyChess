// CammyChess engine: alpha-beta search with quiescence, null-move pruning,
// killer/history move ordering and a tapered piece-square evaluation.
import { Chess, FLAG, sqName } from './chess.js';

export const MATE = 100000;
const INF = 1e9;
const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const PHASE_W = { p: 0, n: 1, b: 1, r: 2, q: 4, k: 0 };

// Piece-square tables from White's point of view, index 0 = a8.
const PST = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
  ke: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
};

function centerDist(sq) {
  const f = sq & 7, r = sq >> 4;
  return Math.max(3 - f, f - 4) + Math.max(3 - r, r - 4);
}
function kingDist(a, b) {
  return Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 4) - (b >> 4)));
}

// Static evaluation from the side to move's perspective.
export function evaluate(c) {
  const b = c.board;
  let mg = 0, eg = 0, phase = 0;
  let wb = 0, bb = 0, wMat = 0, bMat = 0, wPawns = 0, bPawns = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = b[sq];
    if (!p) continue;
    const white = p < 'a';
    const t = white ? p.toLowerCase() : p;
    const idx = white ? (sq >> 4) * 8 + (sq & 7) : (7 - (sq >> 4)) * 8 + (sq & 7);
    phase += PHASE_W[t];
    const s = white ? 1 : -1;
    if (t === 'k') {
      mg += s * PST.k[idx];
      eg += s * PST.ke[idx];
      continue;
    }
    const v = VAL[t] + PST[t][idx];
    mg += s * v; eg += s * v;
    if (t === 'b') { if (white) wb++; else bb++; }
    if (t === 'p') { if (white) wPawns++; else bPawns++; }
    else if (white) wMat += VAL[t]; else bMat += VAL[t];
  }
  if (wb >= 2) { mg += 30; eg += 40; }
  if (bb >= 2) { mg -= 30; eg -= 40; }
  phase = Math.min(phase, 24);
  let score = (mg * phase + eg * (24 - phase)) / 24;

  // Mop-up: help the stronger side drive a lone king to the edge in endgames.
  if (phase <= 8) {
    const wk = c.kings.w, bk = c.kings.b;
    if (wMat > bMat + 200 && bPawns === 0 || (wMat >= 500 && bMat === 0 && bPawns === 0)) {
      score += centerDist(bk) * 12 + (14 - kingDist(wk, bk)) * 5;
    } else if (bMat > wMat + 200 && wPawns === 0 || (bMat >= 500 && wMat === 0 && wPawns === 0)) {
      score -= centerDist(wk) * 12 + (14 - kingDist(wk, bk)) * 5;
    }
  }
  return (c.turn === 'w' ? score : -score) | 0;
}

function hasNonPawn(c, color) {
  const b = c.board;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = b[sq];
    if (!p) continue;
    if ((p < 'a') === (color === 'w') && p !== 'P' && p !== 'p' && p !== 'K' && p !== 'k') return true;
  }
  return false;
}

class Abort extends Error {}

// Compact position key used for repetition detection during search.
export function engineKey(c) {
  const b = c.board;
  let s = c.turn + c.castling + ',' + c.ep;
  for (let sq = 0; sq < 120; sq++) { if (sq & 0x88) { sq += 7; continue; } s += b[sq] || '.'; }
  return s;
}

// Undo any moves left on the board when a search is aborted mid-tree.
function restore(c, len) {
  while (c._hist.length > len) {
    if (c._hist[c._hist.length - 1].m === null) c._unmakeNull();
    else c._unmake();
  }
}

export class Searcher {
  constructor(chess) {
    this.c = chess;
    this.nodes = 0;
    this.killers = [];
    this.history = new Map();
  }

  _moveScore(m, ply, pvMove) {
    if (pvMove && m.from === pvMove.from && m.to === pvMove.to && m.promo === pvMove.promo) return 1e7;
    if (m.captured) return 1e6 + VAL[m.captured.toLowerCase()] * 10 - VAL[m.piece.toLowerCase()];
    if (m.promo) return 9e5 + VAL[m.promo];
    const k = this.killers[ply];
    if (k && ((k[0] && k[0].from === m.from && k[0].to === m.to) || (k[1] && k[1].from === m.from && k[1].to === m.to))) return 8e5;
    return this.history.get(m.from * 128 + m.to) || 0;
  }

  _order(moves, ply, pvMove) {
    const scored = moves.map((m) => [this._moveScore(m, ply, pvMove), m]);
    scored.sort((a, b) => b[0] - a[0]);
    return scored.map((x) => x[1]);
  }

  _checkTime() {
    if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) throw new Abort();
  }

  quiesce(alpha, beta, ply) {
    this._checkTime();
    const stand = evaluate(this.c);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;
    if (ply > 60) return stand;
    const c = this.c, us = c.turn;
    const caps = this._order(c._pseudo(true), ply, null);
    for (const m of caps) {
      // delta pruning
      if (!m.promo && m.captured && stand + VAL[m.captured.toLowerCase()] + 200 < alpha) continue;
      c._make(m);
      if (c._inCheck(us)) { c._unmake(); continue; }
      const s = -this.quiesce(-beta, -alpha, ply + 1);
      c._unmake();
      if (s >= beta) return beta;
      if (s > alpha) alpha = s;
    }
    return alpha;
  }

  negamax(depth, alpha, beta, ply, pv, allowNull = true) {
    this._checkTime();
    pv.length = 0;
    const c = this.c;
    if (ply > 0 && (c.half >= 100 || this._isRepetition())) return 0;
    const inCheck = c._inCheck();
    if (inCheck && ply < 40) depth++;
    if (depth <= 0) { pv.length = 0; return this.quiesce(alpha, beta, ply); }

    // Null-move pruning
    if (allowNull && !inCheck && depth >= 3 && ply > 0 && beta < MATE - 1000 && hasNonPawn(c, c.turn)) {
      c._makeNull();
      this.keyStack.push(null);
      const s = -this.negamax(depth - 3, -beta, -beta + 1, ply + 1, [], false);
      this.keyStack.pop();
      c._unmakeNull();
      if (s >= beta) return beta;
    }

    const us = c.turn;
    const pvMove = this.prevPv && this.prevPv[ply];
    const moves = this._order(c._pseudo(false), ply, pvMove);
    let legal = 0, best = -INF;
    const childPv = [];
    for (const m of moves) {
      c._make(m);
      if (c._inCheck(us)) { c._unmake(); continue; }
      legal++;
      this.keyStack.push(this._key());
      let s;
      // Late move reduction for quiet moves
      if (legal > 4 && depth >= 3 && !inCheck && !m.captured && !m.promo && !c._inCheck()) {
        s = -this.negamax(depth - 2, -alpha - 1, -alpha, ply + 1, childPv);
        if (s > alpha) s = -this.negamax(depth - 1, -beta, -alpha, ply + 1, childPv);
      } else {
        s = -this.negamax(depth - 1, -beta, -alpha, ply + 1, childPv);
      }
      this.keyStack.pop();
      c._unmake();
      if (s > best) best = s;
      if (s > alpha) {
        alpha = s;
        pv.length = 0; pv.push(m, ...childPv);
        if (s >= beta) {
          if (!m.captured) {
            const k = this.killers[ply] || (this.killers[ply] = [null, null]);
            if (!k[0] || k[0].from !== m.from || k[0].to !== m.to) { k[1] = k[0]; k[0] = m; }
            const hk = m.from * 128 + m.to;
            this.history.set(hk, (this.history.get(hk) || 0) + depth * depth);
          }
          return beta;
        }
      }
    }
    if (legal === 0) return inCheck ? -MATE + ply : 0;
    return alpha;
  }

  _key() { return engineKey(this.c); }

  _isRepetition() {
    const ks = this.keyStack;
    const cur = ks[ks.length - 1];
    if (!cur) return false;
    for (let i = ks.length - 3; i >= 0; i -= 2) {
      if (ks[i] === null) return false;
      if (ks[i] === cur) return true;
    }
    return false;
  }

  // Iterative deepening. Returns {move, score, depth, pv, nodes}
  search({ depth = 6, timeMs = 1500, onInfo, rootKeys = [] } = {}) {
    const c = this.c;
    this.deadline = Date.now() + timeMs;
    const start = Date.now();
    this.nodes = 0;
    this.prevPv = null;
    let best = null;
    const rootMoves = c._legal();
    if (!rootMoves.length) return { move: null, score: c._inCheck() ? -MATE : 0, depth: 0, pv: [] };
    for (let d = 1; d <= depth; d++) {
      this.keyStack = rootKeys.slice(-12).concat([this._key()]);
      const pv = [];
      let score;
      const histLen = c._hist.length;
      try {
        score = this.negamax(d, -INF, INF, 0, pv);
      } catch (e) {
        restore(c, histLen);
        if (e instanceof Abort) break;
        throw e;
      }
      if (!pv.length) pv.push(rootMoves[0]);
      best = { move: pv[0], score, depth: d, pv: pv.slice(), nodes: this.nodes, time: Date.now() - start };
      this.prevPv = pv.slice();
      if (onInfo) onInfo(best);
      if (Math.abs(score) > MATE - 500) break; // found a forced mate
      if (Date.now() - start > timeMs * 0.55) break; // next iteration unlikely to finish
    }
    if (!best) best = { move: rootMoves[0], score: 0, depth: 0, pv: [rootMoves[0]], nodes: this.nodes, time: Date.now() - start };
    return best;
  }

  // Score every root move with a full window (used for weaker bot levels and review).
  scoreRootMoves(depth, timeMs = 2000) {
    const c = this.c;
    this.deadline = Date.now() + timeMs;
    const out = [];
    for (const m of c._legal()) {
      c._make(m);
      this.keyStack = [this._key()];
      let s;
      const histLen = c._hist.length;
      try { s = -this.negamax(depth - 1, -INF, INF, 1, []); }
      catch (e) { restore(c, histLen); if (e instanceof Abort) s = -evaluate(c); else throw e; }
      c._unmake();
      out.push({ move: m, score: s });
    }
    return out;
  }
}

// Convert internal engine score (side-to-move) to a UI-friendly object from White's view.
export function scoreToWhite(score, turn) {
  const s = turn === 'w' ? score : -score;
  if (Math.abs(s) > MATE - 1000) {
    const plies = MATE - Math.abs(s);
    const moves = Math.ceil(plies / 2);
    return { mate: s > 0 ? moves : -moves, cp: s > 0 ? 10000 : -10000 };
  }
  return { cp: s };
}

export function pvToSan(fen, pv) {
  const c = new Chess(fen);
  const out = [];
  for (const m of pv) {
    const r = c.move({ from: sqName(m.from), to: sqName(m.to), promotion: m.promo || undefined });
    if (!r) break;
    out.push(r.san);
  }
  return out;
}

// ---------- Bots ----------
export const BOTS = [
  { id: 'pip', name: 'Pip', elo: 400, depth: 1, noise: 300, blunder: 0.35, emoji: '🐣', bio: 'Just learned how the horsey moves.' },
  { id: 'maple', name: 'Maple', elo: 700, depth: 1, noise: 150, blunder: 0.15, emoji: '🍁', bio: 'Loves to attack, forgets to defend.' },
  { id: 'otto', name: 'Otto', elo: 1000, depth: 2, noise: 90, blunder: 0.08, emoji: '🦦', bio: 'Solid club player in training.' },
  { id: 'juniper', name: 'Juniper', elo: 1300, depth: 2, noise: 40, blunder: 0.03, emoji: '🌿', bio: 'Knows her openings and tactics.' },
  { id: 'rook', name: 'Rocco', elo: 1600, depth: 3, noise: 20, blunder: 0.01, emoji: '🏰', bio: 'Patient positional grinder.' },
  { id: 'nova', name: 'Nova', elo: 1900, depth: 4, noise: 8, blunder: 0, emoji: '✨', bio: 'Sharp, calculating and ambitious.' },
  { id: 'atlas', name: 'Atlas', elo: 2200, depth: 6, time: 1500, emoji: '🗿', bio: 'A tournament master. Bring your A-game.' },
  { id: 'titan', name: 'Titan', elo: 2500, depth: 12, time: 3500, emoji: '🤖', bio: 'Full-strength CammyChess engine.' },
];

export function botMove(chess, botId, rootKeys = [], maxTimeMs = Infinity) {
  const bot = BOTS.find((b) => b.id === botId) || BOTS[3];
  const legal = chess._legal();
  if (!legal.length) return null;
  if (bot.noise === undefined) {
    const res = new Searcher(chess).search({ depth: bot.depth, timeMs: Math.min(bot.time, maxTimeMs), rootKeys });
    return res.move;
  }
  // Weak bots: always take a mate in one, otherwise noisy evaluation of all moves.
  for (const m of legal) {
    chess._make(m);
    const mate = chess._inCheck() && chess._legal().length === 0;
    chess._unmake();
    if (mate && Math.random() > bot.blunder) return m;
  }
  if (Math.random() < bot.blunder) return legal[Math.floor(Math.random() * legal.length)];
  const scored = new Searcher(chess).scoreRootMoves(bot.depth, 2500);
  let best = null, bestS = -INF;
  for (const x of scored) {
    const s = x.score + (Math.random() * 2 - 1) * bot.noise;
    if (s > bestS) { bestS = s; best = x.move; }
  }
  return best;
}
