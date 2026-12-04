// Decide which legal move was played on the physical board from how much
// each square changed since the last known position. Pure, no DOM.
import { FLAG } from '../chess.js';

// Squares a move empties and fills (castling moves the rook too, en passant
// removes a pawn from a square the capturing pawn never visits).
export function moveSquares(m) {
  const vacated = [m.from];
  const filled = [m.to];
  const rank = m.from[1];
  if (m.flags & FLAG.KSIDE) { vacated.push('h' + rank); filled.push('f' + rank); }
  if (m.flags & FLAG.QSIDE) { vacated.push('a' + rank); filled.push('d' + rank); }
  if (m.flags & FLAG.EP) vacated.push(m.to[0] + m.from[1]);
  return { vacated, filled, changed: [...vacated, ...filled] };
}

// The change threshold for this scan: at least `base`, and well above the
// noise floor (most squares do not change in a move, so the median is noise).
export function changeThreshold(diffs, base) {
  return Math.max(base, noiseFloor(diffs) * 2.5);
}

function noiseFloor(diffs) {
  const v = Object.values(diffs).sort((a, b) => a - b);
  return v[v.length >> 1];
}

const FILES = 'abcdefgh';
function adjacent(a, b) {
  return Math.abs(FILES.indexOf(a[0]) - FILES.indexOf(b[0])) <= 1 && Math.abs(a[1] - b[1]) <= 1;
}

// moves: verbose legal moves (chess.moves({ verbose: true })).
// diffs: { square: difference } since the last accepted position.
// opts.base: smallest difference that counts as a change (the sensitivity);
// opts.occupancy: optional { square: { e, w, b } } from classify(): how
// likely each square now is to be empty or hold a White or Black piece.
//
// Returns { status, best, candidates, changed, threshold } where status is
//   'none'      nothing changed
//   'high'      one move clearly explains the change
//   'low'       something changed but the match is uncertain
//   'disturbed' too much changed (camera or board moved, lighting)
export function inferMove(moves, diffs, { base = 14, occupancy = null, occupancyWeight = 1 } = {}) {
  const t = changeThreshold(diffs, base);
  const changed = Object.keys(diffs).filter((s) => diffs[s] >= t).sort((a, b) => diffs[b] - diffs[a]);
  // a move changes a handful of squares; if the typical square changed, the
  // camera or the board moved (or the light changed a lot)
  if (noiseFloor(diffs) > base * 0.75 || changed.length > 14) return { status: 'disturbed', best: null, candidates: [], changed, threshold: t };
  if (!changed.length) return { status: 'none', best: null, candidates: [], changed, threshold: t };

  // one candidate per from/to pair: promotions differ only in piece choice
  const groups = new Map();
  for (const m of moves) {
    const key = m.from + m.to;
    if (groups.has(key)) { groups.get(key).promotions.push(m.promotion); continue; }
    groups.set(key, { move: m, promotions: m.promotion ? [m.promotion] : [] });
  }

  const candidates = [];
  for (const { move, promotions } of groups.values()) {
    const sq = moveSquares(move);
    let score = 0;
    let minRatio = Infinity;
    for (const s of sq.changed) {
      const r = (diffs[s] ?? 0) / t;
      // cap each square so one huge change cannot carry a move whose other
      // squares did not change at all
      score += Math.min(r, 3) - 1;
      minRatio = Math.min(minRatio, r);
    }
    if (occupancy) {
      // after the move, vacated squares should look empty and filled ones
      // should show a piece of the mover's colour
      for (const s of sq.vacated) score += occupancyWeight * (2 * (occupancy[s]?.e ?? 0.5) - 1);
      for (const s of sq.filled) score += occupancyWeight * (2 * (occupancy[s]?.[move.color] ?? 0.5) - 1);
    }
    candidates.push({ move, promotions, score, minRatio, squares: sq.changed });
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best) return { status: 'low', best: null, candidates, changed, threshold: t };

  const explained = new Set(best.squares);
  // squares that changed a lot but are not part of the move. A neighbour of
  // a moved piece often changes too (a tall piece overlaps the square behind
  // it in the image), so a neighbour only counts if it changed about as much
  // as the move's own squares.
  const unexplained = changed.filter((s) => !explained.has(s) && diffs[s] >= 1.6 * t &&
    !best.squares.some((m) => adjacent(s, m) && diffs[s] < 0.8 * diffs[m]));
  const second = candidates[1];
  const margin = second ? best.score - second.score : Infinity;
  const high = best.score > 0 && best.minRatio >= 0.85 && margin >= 0.8 && unexplained.length <= 1;
  return { status: high ? 'high' : 'low', best, candidates: candidates.slice(0, 6), changed, unexplained, threshold: t, margin };
}

// Spoken form of a SAN move, e.g. "Knight takes f6, check".
export function sanToSpeech(san) {
  if (!san) return '';
  const names = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' };
  let s = san;
  const suffix = s.endsWith('#') ? ', checkmate' : s.endsWith('+') ? ', check' : '';
  s = s.replace(/[+#]/g, '');
  if (s.startsWith('O-O-O')) return 'Castles queenside' + suffix;
  if (s.startsWith('O-O')) return 'Castles kingside' + suffix;
  const promo = s.match(/=([QRBN])/);
  s = s.replace(/=[QRBN]/, '');
  const m = s.match(/^([KQRBN])?([a-h]?[1-8]?)?(x)?([a-h][1-8])$/);
  if (!m) return san;
  const [, piece, dis, cap, to] = m;
  const parts = [];
  parts.push(piece ? names[piece] : (cap ? `${dis} pawn` : 'Pawn'));
  if (piece && dis) parts.push(dis);
  parts.push(cap ? 'takes' : 'to');
  parts.push(to);
  let out = parts.join(' ');
  if (promo) out += `, promotes to ${names[promo[1]].toLowerCase()}`;
  return out + suffix;
}
