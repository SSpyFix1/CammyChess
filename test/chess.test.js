import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess, START_FEN } from '../js/chess.js';

function perft(c, d) {
  if (d === 0) return 1;
  const ms = c._legal();
  if (d === 1) return ms.length;
  let n = 0;
  for (const m of ms) { c._make(m); n += perft(c, d - 1); c._unmake(); }
  return n;
}

const cases = [
  [START_FEN, [20, 400, 8902, 197281]],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
];

for (const [fen, counts] of cases) {
  test(`perft ${fen}`, () => {
    const c = new Chess(fen);
    counts.forEach((n, i) => assert.equal(perft(c, i + 1), n, `depth ${i + 1}`));
    assert.equal(c.fen(), new Chess(fen).fen());
  });
}

test('SAN, checkmate and PGN round trip', () => {
  const c = new Chess();
  for (const m of ['f3', 'e5', 'g4', 'Qh4#']) assert.ok(c.move(m), m);
  assert.ok(c.isCheckmate());
  assert.deepEqual(c.gameResult(), { result: '0-1', reason: 'checkmate' });
  const pgn = c.pgn({ Result: '0-1' });
  const d = new Chess();
  d.loadPgn(pgn);
  assert.deepEqual(d.history(), ['f3', 'e5', 'g4', 'Qh4#']);
});

test('disambiguation and promotion', () => {
  const c = new Chess('4k3/P7/8/8/8/8/8/R3K2R w KQ - 0 1');
  const sans = c.moves();
  assert.ok(sans.includes('a8=Q+'));
  assert.ok(sans.includes('Rd1'));
  assert.ok(sans.includes('O-O'));
  const d = new Chess('4k3/8/8/8/8/8/4K3/R6R w - - 0 1');
  assert.ok(d.moves().includes('Rad1'));
  assert.ok(d.moves().includes('Rhd1'));
});

test('threefold repetition and insufficient material', () => {
  const c = new Chess();
  for (const m of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']) c.move(m);
  assert.ok(c.isThreefold());
  assert.ok(new Chess('8/8/4k3/8/8/2B5/4K3/8 w - - 0 1').isInsufficientMaterial());
  assert.ok(!new Chess('8/8/4k3/8/8/2R5/4K3/8 w - - 0 1').isInsufficientMaterial());
});

test('PGN with comments and variations', () => {
  const c = new Chess();
  c.loadPgn('[White "a"]\n1. e4 {best by test} e5 (1... c5 2. Nf3) 2. Nf3 $1 Nc6 3. Bb5 a6 *');
  assert.deepEqual(c.history(), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
});

test('all opening lines are legal', async () => {
  const { OPENINGS, findOpening } = await import('../js/openings.js');
  for (const [, name, line] of OPENINGS) {
    const c = new Chess();
    for (const m of line.split(' ')) assert.ok(c.move(m), `${name}: ${m}`);
    assert.equal(c.history().join(' '), line.replace('Bb4+', 'Bb4+'), name);
  }
  assert.equal(findOpening(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3']).name, 'Sicilian Defense: Najdorf Variation');
});

test('puzzle solutions are legal', async () => {
  const { PUZZLES } = await import('../js/puzzles.js');
  assert.ok(PUZZLES.length >= 20);
  for (const p of PUZZLES) {
    const c = new Chess(p.fen);
    for (const m of p.moves) assert.ok(c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }), p.id + ' ' + m);
    if (p.mate) assert.ok(c.isCheckmate(), p.id);
  }
});
