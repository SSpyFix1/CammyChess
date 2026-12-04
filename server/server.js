// CammyChess server: serves the static site and runs real-time online play
// over WebSockets (matchmaking, private challenges, clocks, chat).
// Start with: npm install && npm start   (PORT env var, default 8080)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { Chess } from '../js/chess.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = parseInt(process.env.PORT || '8080', 10);
const RECONNECT_GRACE_MS = 30000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};
const PUBLIC = [/^\/index\.html$/, /^\/css\//, /^\/js\//, /^\/assets\//, /^\/manifest\.webmanifest$/, /^\/sw\.js$/];

const server = http.createServer(async (req, res) => {
  try {
    let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (urlPath === '/' || urlPath.startsWith('/play/')) urlPath = '/index.html';
    if (urlPath === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, players: clients.size, games: games.size })); return; }
    if (!PUBLIC.some((r) => r.test(urlPath))) { res.writeHead(404); res.end('Not found'); return; }
    const file = path.resolve(ROOT, '.' + urlPath);
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
    const st = await stat(file);
    if (!st.isFile()) throw new Error('not a file');
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404); res.end('Not found');
  }
});

// ---------- state ----------
const clients = new Map();   // clientId -> { id, name, ws, rating, gameId }
const seeks = new Map();     // seekId -> { id, clientId, tc }
const privates = new Map();  // code -> { code, clientId, tc, color }
const games = new Map();     // gameId -> game

const TCS = { '1+0': [60, 0], '2+1': [120, 1], '3+0': [180, 0], '3+2': [180, 2], '5+0': [300, 0], '10+0': [600, 0], '15+10': [900, 10], '30+0': [1800, 0] };
const id = (n = 6) => randomBytes(n).toString('base64url');
const clean = (s, max = 20) => String(s || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, max);

function send(client, msg) {
  if (client && client.ws && client.ws.readyState === 1) client.ws.send(JSON.stringify(msg));
}
function broadcastLobby() {
  const list = [...seeks.values()].map((s) => ({ id: s.id, name: clients.get(s.clientId)?.name, rating: clients.get(s.clientId)?.rating, tc: s.tc }));
  for (const c of clients.values()) if (!c.gameId) send(c, { type: 'lobby', online: clients.size, playing: games.size * 2, seeks: list });
}
function removeSeeks(clientId) {
  for (const [k, s] of seeks) if (s.clientId === clientId) seeks.delete(k);
  for (const [k, p] of privates) if (p.clientId === clientId) privates.delete(k);
}

// ---------- games ----------
function createGame(aId, bId, tc, aColor = null) {
  const a = clients.get(aId), b = clients.get(bId);
  if (!a || !b) return;
  removeSeeks(aId); removeSeeks(bId);
  const [base, inc] = TCS[tc] || TCS['5+0'];
  const aWhite = aColor ? aColor === 'w' : Math.random() < 0.5;
  const g = {
    id: id(8), tc, base: base * 1000, inc: inc * 1000,
    white: aWhite ? aId : bId, black: aWhite ? bId : aId,
    chess: new Chess(), clocks: { w: base * 1000, b: base * 1000 }, lastMoveAt: null,
    drawOffer: null, rematch: new Set(), over: false, timer: null, chat: [], disconnectTimers: {},
  };
  games.set(g.id, g);
  a.gameId = g.id; b.gameId = g.id;
  for (const [cid, color] of [[g.white, 'w'], [g.black, 'b']]) {
    send(clients.get(cid), { type: 'gameStart', ...gameInfo(g), color });
  }
  broadcastLobby();
}

function gameInfo(g) {
  const w = clients.get(g.white), b = clients.get(g.black);
  return {
    gameId: g.id, tc: g.tc, base: g.base, inc: g.inc,
    white: { name: w?.name || 'White', rating: w?.rating }, black: { name: b?.name || 'Black', rating: b?.rating },
    moves: g.chess.history(), clocks: liveClocks(g), turn: g.chess.turn, over: g.over,
  };
}

function liveClocks(g) {
  const c = { ...g.clocks };
  if (g.lastMoveAt && !g.over && g.chess.history().length >= 2) c[g.chess.turn] -= Date.now() - g.lastMoveAt;
  return c;
}

function scheduleFlag(g) {
  clearTimeout(g.timer);
  if (g.over || g.chess.history().length < 2) return;
  const t = g.chess.turn;
  g.timer = setTimeout(() => {
    const c = liveClocks(g);
    if (c[t] <= 0) {
      g.clocks[t] = 0;
      // flag vs. a lone king is a draw
      const opp = t === 'w' ? 'b' : 'w';
      const hasMaterial = g.chess.boardArray().some((row) => row.some((p) => p && p.color === opp && p.type !== 'k'));
      endGame(g, hasMaterial ? (t === 'w' ? '0-1' : '1-0') : '1/2-1/2', hasMaterial ? 'timeout' : 'timeout vs insufficient material');
    } else scheduleFlag(g);
  }, Math.max(20, liveClocks(g)[t] + 10));
}

function endGame(g, result, reason) {
  if (g.over) return;
  g.over = true;
  clearTimeout(g.timer);
  if (g.lastMoveAt && g.chess.history().length >= 2) g.clocks[g.chess.turn] = Math.max(0, liveClocks(g)[g.chess.turn]);
  const w = clients.get(g.white), b = clients.get(g.black);
  let deltas = null;
  if (w && b && g.chess.history().length >= 2) {
    const sw = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
    const ew = 1 / (1 + 10 ** ((b.rating - w.rating) / 400));
    const dw = Math.round(32 * (sw - ew));
    w.rating += dw; b.rating -= dw;
    deltas = { w: dw, b: -dw };
  }
  for (const c of [w, b]) send(c, { type: 'gameEnd', gameId: g.id, result, reason, clocks: g.clocks, deltas, ratings: { w: w?.rating, b: b?.rating } });
}

function leaveGame(client) {
  const g = games.get(client.gameId);
  client.gameId = null;
  if (!g) return;
  const other = clients.get(g.white === client.id ? g.black : g.white);
  if (!g.over) endGame(g, g.white === client.id ? '0-1' : '1-0', 'resignation');
  if (other) send(other, { type: 'opponentLeft' });
  if (!other || other.gameId !== g.id) games.delete(g.id);
}

function handle(client, msg) {
  const g = client.gameId ? games.get(client.gameId) : null;
  const color = g ? (g.white === client.id ? 'w' : 'b') : null;
  const opponent = g ? clients.get(color === 'w' ? g.black : g.white) : null;
  switch (msg.type) {
    case 'seek': {
      if (client.gameId || !TCS[msg.tc]) return;
      // match an existing seek with the same time control
      for (const s of seeks.values()) {
        if (s.tc === msg.tc && s.clientId !== client.id && clients.get(s.clientId) && !clients.get(s.clientId).gameId) {
          createGame(s.clientId, client.id, msg.tc);
          return;
        }
      }
      removeSeeks(client.id);
      const s = { id: id(), clientId: client.id, tc: msg.tc };
      seeks.set(s.id, s);
      send(client, { type: 'seeking', tc: msg.tc });
      broadcastLobby();
      break;
    }
    case 'acceptSeek': {
      const s = seeks.get(msg.id);
      if (!s || s.clientId === client.id || client.gameId) return send(client, { type: 'error', message: 'That challenge is no longer available' });
      createGame(s.clientId, client.id, s.tc);
      break;
    }
    case 'cancelSeek': removeSeeks(client.id); broadcastLobby(); send(client, { type: 'seekCancelled' }); break;
    case 'createPrivate': {
      if (client.gameId || !TCS[msg.tc]) return;
      removeSeeks(client.id);
      const code = id(5);
      privates.set(code, { code, clientId: client.id, tc: msg.tc, color: ['w', 'b'].includes(msg.color) ? msg.color : null });
      send(client, { type: 'privateCreated', code, tc: msg.tc });
      break;
    }
    case 'joinPrivate': {
      const p = privates.get(String(msg.code || ''));
      if (!p || !clients.get(p.clientId)) return send(client, { type: 'error', message: 'Invite link expired or invalid' });
      if (p.clientId === client.id) return send(client, { type: 'error', message: 'Share this link with a friend — you can\'t join your own game' });
      privates.delete(p.code);
      createGame(p.clientId, client.id, p.tc, p.color);
      break;
    }
    case 'move': {
      if (!g || g.over || g.chess.turn !== color) return;
      const uci = String(msg.uci || '');
      const m = g.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if (!m) return send(client, { type: 'error', message: 'Illegal move', resync: gameInfo(g) });
      const now = Date.now();
      const ply = g.chess.history().length;
      if (ply > 2) { g.clocks[color] -= now - g.lastMoveAt; g.clocks[color] += g.inc; }
      g.lastMoveAt = now;
      g.drawOffer = null;
      if (g.clocks[color] <= 0) { g.clocks[color] = 0; endGame(g, color === 'w' ? '0-1' : '1-0', 'timeout'); return; }
      const payload = { type: 'move', gameId: g.id, uci: m.lan, san: m.san, clocks: g.clocks, ply };
      send(clients.get(g.white), payload); send(clients.get(g.black), payload);
      const r = g.chess.gameResult();
      if (r) endGame(g, r.result, r.reason); else scheduleFlag(g);
      break;
    }
    case 'resign': if (g && !g.over) endGame(g, color === 'w' ? '0-1' : '1-0', g.chess.history().length < 2 ? 'abort' : 'resignation'); break;
    case 'offerDraw':
      if (!g || g.over) return;
      if (g.drawOffer && g.drawOffer !== color) { endGame(g, '1/2-1/2', 'agreement'); return; }
      g.drawOffer = color;
      send(opponent, { type: 'drawOffer' });
      send(client, { type: 'info', message: 'Draw offer sent' });
      break;
    case 'declineDraw': if (g && g.drawOffer && g.drawOffer !== color) { g.drawOffer = null; send(opponent, { type: 'info', message: 'Draw offer declined' }); } break;
    case 'chat': {
      if (!g) return;
      const text = String(msg.text || '').slice(0, 200).trim();
      if (!text) return;
      const line = { from: client.name, color, text };
      g.chat.push(line);
      send(clients.get(g.white), { type: 'chat', ...line }); send(clients.get(g.black), { type: 'chat', ...line });
      break;
    }
    case 'rematch': {
      if (!g || !g.over) return;
      g.rematch.add(client.id);
      if (opponent && g.rematch.size === 2) {
        games.delete(g.id);
        // swap colours
        createGame(g.black, g.white, g.tc, 'w');
      } else send(opponent, { type: 'rematchOffer' });
      break;
    }
    case 'leave': leaveGame(client); broadcastLobby(); break;
    default: break;
  }
}

// ---------- websocket ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', (ws) => {
  let client = null;
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!client) {
      if (msg.type !== 'hello') return;
      const cid = /^[\w-]{8,40}$/.test(msg.clientId || '') ? msg.clientId : id(12);
      client = clients.get(cid);
      if (client) {
        // reconnect: replace socket
        if (client.ws && client.ws !== ws && client.ws.readyState === 1) client.ws.close(4000, 'replaced');
        client.ws = ws;
        client.name = clean(msg.name) || client.name;
        const g = client.gameId && games.get(client.gameId);
        if (g) {
          clearTimeout(g.disconnectTimers[cid]);
          const color = g.white === cid ? 'w' : 'b';
          send(client, { type: 'gameStart', ...gameInfo(g), color, resumed: true, chat: g.chat });
          send(clients.get(color === 'w' ? g.black : g.white), { type: 'info', message: 'Opponent reconnected' });
        }
      } else {
        client = { id: cid, name: clean(msg.name) || 'Guest' + Math.floor(Math.random() * 9000 + 1000), ws, rating: 1200, gameId: null };
        clients.set(cid, client);
      }
      send(client, { type: 'welcome', clientId: cid, name: client.name, rating: client.rating });
      broadcastLobby();
      return;
    }
    try { handle(client, msg); } catch (e) { console.error(e); }
  });
  ws.on('close', () => {
    if (!client || client.ws !== ws) return;
    removeSeeks(client.id);
    const g = client.gameId && games.get(client.gameId);
    if (g && !g.over) {
      const color = g.white === client.id ? 'w' : 'b';
      send(clients.get(color === 'w' ? g.black : g.white), { type: 'info', message: `Opponent disconnected — they have ${RECONNECT_GRACE_MS / 1000}s to return` });
      g.disconnectTimers[client.id] = setTimeout(() => {
        if (client.ws === ws) { endGame(g, color === 'w' ? '0-1' : '1-0', 'abandonment'); clients.delete(client.id); }
      }, RECONNECT_GRACE_MS);
    } else {
      setTimeout(() => { if (client.ws === ws) { clients.delete(client.id); broadcastLobby(); } }, 5000);
    }
    broadcastLobby();
  });
});

// clean up finished games nobody is looking at
setInterval(() => {
  for (const [gid, g] of games) {
    if (!g.over) continue;
    const w = clients.get(g.white), b = clients.get(g.black);
    if ((!w || w.gameId !== gid) && (!b || b.gameId !== gid)) games.delete(gid);
  }
}, 60000).unref();

server.listen(PORT, () => console.log(`CammyChess running at http://localhost:${PORT}`));
