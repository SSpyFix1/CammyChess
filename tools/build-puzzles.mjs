// Verifies candidate puzzle positions with the engine and writes js/puzzles.js.
// Usage: node tools/build-puzzles.mjs
import { writeFileSync } from 'fs';
import { Chess, sqName } from '../js/chess.js';
import { Searcher, MATE } from '../js/engine.js';

// [fen, themes, rating]
const CANDIDATES = [
  ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'mateIn1 backRank', 500],
  ['3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', 'mateIn1 backRank', 520],
  ['r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 'mateIn1 opening', 600],
  ['rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', 'mateIn1 opening', 450],
  ['6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', 'mateIn1 smotheredMate', 700],
  ['7k/8/6K1/8/8/8/8/1Q6 w - - 0 1', 'mateIn1 endgame', 480],
  ['k7/7R/8/8/8/8/8/1R4K1 w - - 0 1', 'mateIn1 rookLadder', 550],
  ['r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'mateIn1 opening', 620],
  ['6k1/8/8/8/8/1q6/5PPP/6K1 b - - 0 1', 'mateIn1 backRank', 560],
  ['6k1/5p1p/6pQ/8/8/2B5/8/6K1 w - - 0 1', 'mateIn1 kingsideAttack', 750],
  ['3rkr2/8/8/8/8/1Q6/8/6K1 w - - 0 1', 'mateIn1 epauletteMate', 800],
  ['7k/8/6K1/8/8/8/8/R7 w - - 0 1', 'mateIn1 endgame', 430],
  ['7k/1R6/5N2/8/8/8/8/6K1 w - - 0 1', 'mateIn1 arabianMate', 850],
  ['6k1/8/8/8/8/5n2/1r6/7K b - - 0 1', 'mateIn1 arabianMate', 870],
  ['r1b1kbnr/pppp1ppp/2n5/4p1q1/4P3/3P4/PPP2PPP/RN1QKBNR b KQkq - 0 1', 'mateIn1 opening', 900],
  ['2kr4/ppp5/8/8/8/8/5PPP/3RR1K1 w - - 0 1', 'mateIn2 backRank', 950],
  ['5r1k/pp4pp/8/6N1/2Q5/8/5PPP/6K1 w - - 0 1', 'mateIn2 smotheredMate sacrifice', 1300],
  ['r4rk1/5ppp/8/8/8/8/1Q3PPP/2R3K1 w - - 0 1', 'mateIn2 backRank', 1100],
  ['6k1/pp3ppp/8/8/8/8/1q3PPP/2R1R1K1 w - - 0 1', 'mateIn2 backRank', 1150],
  ['1k6/ppp5/8/8/8/8/3Q4/3R2K1 w - - 0 1', 'mateIn2 backRank', 1000],
  ['5rk1/5ppp/8/8/8/2B5/6PP/3Q2K1 w - - 0 1', 'mateIn2', 1400],
  ['r1bq1rk1/pppp1ppp/2n5/2b1p1N1/2B1P1n1/8/PPPP1PPP/RNBQ1RK1 w - - 0 1', 'mateIn2 sacrifice', 1500],
  ['6k1/5ppp/4p3/8/8/8/5PPP/1Q4K1 w - - 0 1', 'mateIn2 backRank', 900],
  ['r3k3/ppp2ppp/8/3N4/8/8/PPP2PPP/4K3 w - - 0 1', 'fork advantage', 800],
  ['8/8/2k4q/8/8/8/8/R5K1 w - - 0 1', 'skewer advantage', 900],
  ['4k3/8/8/1N1q4/8/8/8/4K3 w - - 0 1', 'fork advantage', 750],
  ['6k1/8/2n1r3/8/3P4/8/5PPP/6K1 w - - 0 1', 'fork pawnFork advantage', 950],
  ['3qk3/8/8/8/8/8/8/3QK2R w K - 0 1', 'skewer pin advantage', 1000],
  ['4k3/4r3/8/8/8/8/8/4R1K1 w - - 0 1', 'pin advantage', 850],
  ['r3k2r/ppp2ppp/2n5/3q4/8/2N5/PPP2PPP/R3K2R w KQkq - 0 1', 'fork advantage', 1200],
  ['6k1/5ppp/8/8/1b6/8/3Q1PPP/4R1K1 b - - 0 1', 'pin advantage', 1100],
  ['2r3k1/5ppp/8/8/8/8/1q3PPP/3QR1K1 b - - 0 1', 'deflection advantage', 1350],
  ['8/8/8/8/8/k7/2K4p/8 b - - 0 1', 'promotion endgame', 600],
  ['8/1P6/8/8/8/8/k7/6K1 w - - 0 1', 'promotion endgame', 500],
  ['8/8/1k6/8/8/8/6p1/6K1 w - - 0 1', 'endgame', 700],
  ['4r1k1/5ppp/8/8/8/8/5PPP/1R2R1K1 w - - 0 1', 'exchange advantage', 1000],
  ['r1b1k2r/ppppqppp/2n5/8/1b2n3/2N5/PPPQBPPP/R1B1KNR1 b Qkq - 0 1', 'advantage', 1600],
  ['r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'fork advantage', 700],
  ['8/5k2/8/8/8/8/r5P1/4KB2 w - - 0 1', 'fork advantage', 900],
  ['r5k1/8/8/8/8/8/5PPP/3Q2K1 w - - 0 1', 'fork advantage', 950],
  ['q3k3/8/8/8/B7/8/6PP/R5K1 w - - 0 1', 'discoveredAttack advantage', 1250],
  ['7k/8/5K2/8/8/8/8/6R1 w - - 0 1', 'mateIn2 endgame', 1100],
  ['2r3k1/p4ppp/8/8/8/8/P4PPP/1R1R2K1 b - - 0 1', 'advantage', 1000],
  ['r1bqk2r/pppp1ppp/2n2n2/2b1p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'mateIn1 opening', 580],
  ['k7/pp6/8/8/8/8/1Q6/6K1 w - - 0 1', 'mateIn2 endgame', 1050],
  ['7k/6pp/8/8/8/8/1B4PP/3R2K1 w - - 0 1', 'mateIn2 backRank', 1050],
  ['r6k/6pp/7N/8/8/8/1Q6/6K1 w - - 0 1', 'mateIn2 smotheredMate', 1250],
  ['5k2/5ppp/8/8/8/8/5PPP/2R1R1K1 w - - 0 1', 'mateIn2 backRank', 1000],
];

const toUci = (m) => sqName(m.from) + sqName(m.to) + (m.promo || '');

function mateIn(c, maxPlies, timeMs = 6000) {
  const r = new Searcher(c).search({ depth: maxPlies + 1, timeMs });
  return r;
}

const out = [];
let id = 1;
for (const [fen, themes, rating] of CANDIDATES) {
  const c = new Chess(fen);
  const err = c.validate();
  if (err || c.isGameOver()) { console.log('INVALID', fen, err); continue; }
  const s = new Searcher(c);
  const best = s.search({ depth: 9, timeMs: 8000 });
  const isMate = best.score > MATE - 100;
  let moves;
  if (isMate) {
    const plies = MATE - best.score;
    moves = best.pv.slice(0, plies).map(toUci);
    // uniqueness of the first move: no other move mates as fast
    if (plies > 1) {
      const alts = [];
      for (const m of new Chess(fen)._legal()) {
        if (toUci(m) === moves[0]) continue;
        const cc = new Chess(fen); cc._make(m);
        const r = new Searcher(cc).search({ depth: plies + 1, timeMs: 3000 });
        if (r.score <= -(MATE - plies)) alts.push(toUci(m));
      }
      if (alts.length) { console.log('NOT UNIQUE', fen, alts); continue; }
    }
    const realThemes = themes.replace(/mateIn\d/, 'mateIn' + Math.ceil(plies / 2));
    out.push({ id: 'p' + id++, fen, moves, rating, themes: realThemes.split(' '), mate: true });
  } else {
    if (best.score < 250) { console.log('NOT WINNING', fen, best.score); continue; }
    const roots = new Searcher(new Chess(fen)).scoreRootMoves(5, 20000).sort((a, b) => b.score - a.score);
    if (roots.length > 1 && roots[0].score - roots[1].score < 200) { console.log('AMBIGUOUS', fen, roots.slice(0, 3).map((x) => [toUci(x.move), x.score])); continue; }
    if (toUci(roots[0].move) !== toUci(best.move)) { console.log('DISAGREE', fen); continue; }
    moves = best.pv.slice(0, 3).map(toUci);
    if (moves.length % 2 === 0) moves.pop();
    out.push({ id: 'p' + id++, fen, moves, rating, themes: themes.split(' '), mate: false });
  }
  console.log('OK', out[out.length - 1].themes.join(','), fen, moves.join(' '));
}

writeFileSync(new URL('../js/puzzles.js', import.meta.url),
  '// Generated by tools/build-puzzles.mjs — every solution verified by the CammyChess engine.\n' +
  'export const PUZZLES = ' + JSON.stringify(out, null, 1) + ';\n');
console.log(out.length, 'puzzles written');
