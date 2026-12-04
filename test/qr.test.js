import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, rsDivisor, rsRemainder, formatBits, versionBits } from '../js/qr.js';

test('Reed-Solomon matches the published HELLO WORLD 1-M example', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(rsRemainder(data, rsDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format and version information match the standard tables', () => {
  assert.equal(formatBits(0).toString(2).padStart(15, '0'), '101010000010010'); // M, mask 0
  assert.equal(formatBits(5).toString(2).padStart(15, '0'), '100000011001110'); // M, mask 5
  assert.equal(versionBits(7).toString(2).padStart(18, '0'), '000111110010010100');
  assert.equal(versionBits(10).toString(2).padStart(18, '0'), '001010010011010011');
});

// ---- an independent decoder: reads the symbol back and checks every block's syndromes ----
const EXP = new Array(512), LOG = new Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const BLOCKS_M = { 1: [[1, 16]], 2: [[1, 28]], 3: [[1, 44]], 4: [[2, 32]], 5: [[2, 43]], 6: [[4, 27]], 7: [[4, 31]], 8: [[2, 38], [2, 39]], 9: [[3, 36], [2, 37]], 10: [[4, 43], [1, 44]] };
const ECC_M = { 1: 10, 2: 16, 3: 26, 4: 18, 5: 24, 6: 16, 7: 18, 8: 22, 9: 22, 10: 26 };
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
const MASK = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];

function decode(m) {
  const n = m.length, ver = (n - 17) / 4;
  // finder patterns
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
      const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      assert.equal(m[r0 + r][c0 + c], d !== 2, 'finder pattern');
    }
  }
  // format info, first copy (row 8 then column 8), both copies must agree
  const a = [], b = [];
  for (let c = 0; c <= 8; c++) if (c !== 6) a.push(m[8][c]);
  for (let r = 7; r >= 0; r--) if (r !== 6) a.push(m[r][8]);
  for (let r = n - 1; r >= n - 7; r--) b.push(m[r][8]);
  for (let c = n - 8; c < n; c++) b.push(m[8][c]);
  const fa = parseInt(a.map(Number).join(''), 2), fb = parseInt(b.map(Number).join(''), 2);
  assert.equal(fa, fb, 'format copies agree');
  const fmt = fa ^ 0x5412;
  assert.equal(fmt >> 13, 0, 'level M');
  const mask = (fmt >> 10) & 7;
  assert.equal(fa, formatBits(mask));
  assert.equal(m[n - 8][8], true, 'dark module');
  // which modules carry data
  const reserved = Array.from({ length: n }, () => new Array(n).fill(false));
  const box = (r0, c0, h, w) => { for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) if (r >= 0 && c >= 0 && r < n && c < n) reserved[r][c] = true; };
  box(0, 0, 9, 9); box(0, n - 8, 9, 8); box(n - 8, 0, 8, 9);
  box(6, 0, 1, n); box(0, 6, n, 1);
  for (const r of ALIGN[ver]) for (const c of ALIGN[ver]) {
    if ((r < 9 && c < 9) || (r < 9 && c > n - 9) || (r > n - 9 && c < 9)) continue; // overlaps a finder
    box(r - 2, c - 2, 5, 5);
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) assert.equal(m[r + dr][c + dc], Math.max(Math.abs(dr), Math.abs(dc)) !== 1, 'alignment pattern');
  }
  if (ver >= 7) { box(0, n - 11, 6, 3); box(n - 11, 0, 3, 6); }
  for (let i = 8; i < n - 8; i++) { assert.equal(m[6][i], i % 2 === 0); assert.equal(m[i][6], i % 2 === 0); }
  // read bits in zigzag order
  const bits = [];
  let up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let k = 0; k < n; k++) {
      const r = up ? n - 1 - k : k;
      for (const cc of [c, c - 1]) if (!reserved[r][cc]) bits.push(m[r][cc] !== MASK[mask](r, cc));
    }
    up = !up;
  }
  const words = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((x, y) => (x << 1) | y, 0));
  // de-interleave
  const groups = BLOCKS_M[ver].flatMap(([count, len]) => Array(count).fill(len));
  const ecc = ECC_M[ver];
  const blocks = groups.map(() => []);
  let p = 0;
  for (let i = 0; i < Math.max(...groups); i++) groups.forEach((len, j) => { if (i < len) blocks[j].push(words[p++]); });
  for (let i = 0; i < ecc; i++) groups.forEach((_, j) => blocks[j].push(words[p++]));
  const data = [];
  for (const blk of blocks) {
    for (let i = 0; i < ecc; i++) {
      let s = 0;
      for (const w of blk) s = mul(s, EXP[i]) ^ w;
      assert.equal(s, 0, 'syndrome');
    }
    data.push(...blk.slice(0, blk.length - ecc));
  }
  const dbits = data.flatMap((w) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (w >> i) & 1));
  const read = (i, len) => dbits.slice(i, i + len).reduce((x, y) => (x << 1) | y, 0);
  assert.equal(read(0, 4), 4, 'byte mode');
  const cbits = ver < 10 ? 8 : 16;
  const len = read(4, cbits);
  const bytes = [];
  for (let i = 0; i < len; i++) bytes.push(read(4 + cbits + i * 8, 8));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

test('generated symbols decode back to the input at every version and mask', () => {
  const versions = new Set();
  for (const len of [1, 10, 14, 20, 26, 40, 60, 62, 63, 84, 100, 122, 140, 154, 180, 213]) {
    // byte length = len; one 2-byte character checks UTF-8 handling
    const text = (len > 1 ? 'Ü' : '') + Array.from({ length: Math.max(0, len - (len > 1 ? 2 : 0)) }, (_, i) => 'https://x.io/#/phonecam/abcd-1234?'[i % 34]).join('');
    const m = qrMatrix(text);
    versions.add((m.length - 17) / 4);
    assert.equal(decode(m), text);
  }
  assert.ok(versions.size >= 8, `covered versions ${[...versions]}`);
  for (let mask = 0; mask < 8; mask++) assert.equal(decode(qrMatrix('https://sspyfix1.github.io/CammyChess/#/phonecam/k7mq-x2pd', mask)), 'https://sspyfix1.github.io/CammyChess/#/phonecam/k7mq-x2pd');
});

test('text longer than version 10 holds is rejected', () => {
  assert.throws(() => qrMatrix('x'.repeat(300)));
});
