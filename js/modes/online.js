// Online play client: lobby, quick pairing, private invite links, live games.
import { Chess } from '../chess.js';
import { Clock, esc } from '../game-view.js';
import { findOpening } from '../openings.js';
import { getProfile, addGame, settings } from '../storage.js';
import { play as sfx } from '../sound.js';
import { modal, toast, confirmDialog, copyText } from '../ui.js';
import { TIME_CONTROLS } from './play.js';
import { HostSocket, GuestSocket } from '../net/p2p.js';

const ONLINE_TCS = TIME_CONTROLS.filter((t) => t.id !== 'none');

function clientId() {
  let id = localStorage.getItem('cammychess.clientId');
  if (!id) { id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('cammychess.clientId', id); }
  return id;
}

export class OnlineController {
  constructor(app, { join = null } = {}) {
    this.app = app;
    this.view = app.view;
    // Invite codes look like "CODE" (Node server) or "ROOM~CODE" (direct peer-to-peer game).
    const [a, b] = String(join || '').split('~');
    this.p2pRoom = b ? a : null;
    this.joinCode = (b || a) || null;
    this.mode = this.p2pRoom ? 'p2p' : 'server';
    this.state = 'connecting';
    this.tc = '5+0';
    this.lobby = { online: 0, playing: 0, seeks: [] };
    this.chat = [];
  }

  start() {
    this.app.go('game');
    this.view.setController(this);
    this.view.setClock(null);
    this.view.hideEval();
    this.view.gameOver = true;
    this.view.reset(new Chess());
    this.view.annotations = null;
    const prof = getProfile();
    this.view.setPlayers({ name: 'Opponent', avatar: '❔' }, { name: prof.name, avatar: prof.avatar });
    this.view.setOrientation('w');
    this.renderPanel();
    this.connect();
  }

  destroy() {
    this.destroyed = true;
    if (this.ws) { try { this.send({ type: 'leave' }); this.ws.close(); } catch { /* ignore */ } }
    if (this.view.clock) this.view.clock.stop();
    this.view.setClock(null);
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    if (this.mode === 'p2p') ws = this.p2pRoom ? new GuestSocket(this.p2pRoom) : new HostSocket();
    else {
      try { ws = new WebSocket(`${proto}//${location.host}/ws`); } catch { this.serverless(); return; }
    }
    this.ws = ws;
    // No game server (static hosting like Netlify/Vercel): fall back to direct peer-to-peer play.
    const fail = () => { if (this.mode === 'server') this.serverless(); else this.offline(ws.closeReason); };
    const timeout = setTimeout(() => { if (ws.readyState !== 1) { ws.onclose = null; ws.close(); fail(); } }, this.mode === 'p2p' ? 15000 : 5000);
    ws.onopen = () => {
      clearTimeout(timeout);
      this.send({ type: 'hello', name: getProfile().name, clientId: clientId() });
    };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this.onMessage(m); };
    ws.onclose = (e) => {
      clearTimeout(timeout);
      if (this.destroyed || ws !== this.ws) return;
      ws.closeReason = e && e.reason;
      if (this.state === 'connecting') { fail(); return; }
      if (this.state === 'playing') { toast('Connection lost — reconnecting…'); setTimeout(() => !this.destroyed && this.connect(), 1500); return; }
      this.offline();
    };
    ws.onerror = () => {};
  }

  send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }

  serverless() {
    if (this.destroyed) return;
    this.mode = 'p2p';
    this.connect();
  }

  offline(reason) {
    if (this.destroyed) return;
    this.state = 'offline';
    this.offlineReason = reason || null;
    this.renderPanel();
  }

  onMessage(m) {
    if (this.destroyed) return;
    switch (m.type) {
      case 'welcome':
        this.me = m;
        if (this.state === 'connecting') this.state = 'lobby';
        if (this.joinCode) { this.send({ type: 'joinPrivate', code: this.joinCode }); this.joinCode = null; }
        this.renderPanel();
        break;
      case 'lobby':
        this.lobby = m;
        if (this.state === 'lobby' || this.state === 'seeking' || this.state === 'private') this.renderLobbyLists();
        break;
      case 'seeking': this.state = 'seeking'; this.renderPanel(); break;
      case 'seekCancelled': this.state = 'lobby'; this.renderPanel(); break;
      case 'privateCreated': this.state = 'private'; this.privateCode = m.code; this.renderPanel(); break;
      case 'gameStart': this.startGame(m); break;
      case 'move': this.onRemoteMove(m); break;
      case 'gameEnd': this.onEnd(m); break;
      case 'drawOffer': this.drawOffered = true; this.renderActions(); toast('Your opponent offers a draw'); break;
      case 'rematchOffer': this.rematchOffered = true; this.renderActions(); toast('Your opponent wants a rematch'); break;
      case 'opponentLeft': this.opponentLeft = true; this.renderActions(); toast('Your opponent left'); break;
      case 'chat': this.chat.push(m); this.renderChat(); if (m.color !== this.color) sfx('move'); break;
      case 'info': toast(m.message); break;
      case 'error':
        toast(m.message);
        if (m.resync) this.startGame({ ...m.resync, color: this.color, resumed: true });
        break;
      default: break;
    }
  }

  // ---------- game ----------
  startGame(m) {
    this.state = 'playing';
    this.game = m;
    this.color = m.color;
    this.over = !!m.over;
    this.drawOffered = false;
    this.rematchOffered = false;
    this.opponentLeft = false;
    this.record = null;
    if (!m.resumed) this.chat = [];
    else if (m.chat) this.chat = m.chat;
    const c = new Chess();
    for (const san of m.moves || []) c.move(san);
    this.view.gameOver = this.over;
    this.view.reset(c);
    this.view.setOrientation(this.color);
    this.view.setPlayers(
      { name: m.white.name, rating: m.white.rating, avatar: '♔' },
      { name: m.black.name, rating: m.black.rating, avatar: '♚' });
    const clock = new Clock(m.base, m.inc, null);
    clock.time = { ...m.clocks };
    this.view.setClock(clock);
    if ((m.moves || []).length >= 2 && !this.over) clock.start(c.turn);
    this.renderPanel();
    if (!m.resumed) { sfx('start'); toast(`Game on! You play ${this.color === 'w' ? 'White' : 'Black'}`); }
  }

  movable() {
    if (this.state !== 'playing' || this.over || !this.view.isLive()) return null;
    return this.view.chess.turn === this.color ? this.color : null;
  }

  onUserMove(from, to, promotion) {
    const m = this.view.play({ from, to, promotion });
    if (!m) return false;
    this.send({ type: 'move', uci: m.lan });
    this.drawOffered = false;
    // optimistic clock switch; server corrects on echo
    const clock = this.view.clock;
    if (clock && this.view.moves.length >= 2) clock.start(this.view.chess.turn);
    this.updateOpening();
    this.renderActions();
    return true;
  }

  onRemoteMove(m) {
    const view = this.view;
    const last = view.moves[view.moves.length - 1];
    // our own move echoed back
    if (view.moves.length === m.ply && last && last.lan === m.uci) {
      // already applied
    } else if (view.moves.length === m.ply - 1) {
      const wasLive = view.isLive();
      const mv = view.play({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] }, { animate: wasLive });
      if (!mv) { this.send({ type: 'hello', name: getProfile().name, clientId: clientId() }); return; }
    }
    const clock = view.clock;
    if (clock) {
      clock.time = { ...m.clocks };
      if (m.ply >= 2) clock.start(view.chess.turn); else clock.stop();
      view.renderClocksOnly();
    }
    this.updateOpening();
    this.renderActions();
  }

  onEnd(m) {
    this.over = true;
    this.view.gameOver = true;
    if (this.view.clock) { this.view.clock.stop(); this.view.clock.time = { ...m.clocks }; this.view.renderClocksOnly(); }
    sfx('end');
    const prof = getProfile();
    const names = { w: this.game.white.name, b: this.game.black.name };
    const opening = findOpening(this.view.chess.history());
    const headers = {
      Event: 'Online game', White: names.w, Black: names.b, Result: m.result,
      WhiteElo: this.game.white.rating, BlackElo: this.game.black.rating, TimeControl: this.game.tc.replace('+', '+'), Termination: m.reason,
    };
    if (opening) { headers.ECO = opening.eco; headers.Opening = opening.name; }
    if (this.view.moves.length >= 2) {
      this.record = addGame({
        mode: 'online', white: names.w, black: names.b, whiteElo: headers.WhiteElo, blackElo: headers.BlackElo,
        result: m.result, reason: m.reason, pgn: this.view.chess.pgn(headers), tc: this.game.tc,
        opening: opening ? opening.name : null, humanColor: this.color, ratingDelta: m.deltas && this.mode !== 'p2p' ? m.deltas[this.color] : null, plies: this.view.moves.length,
      });
    }
    void prof;
    const score = m.result === '1/2-1/2' ? 0.5 : (m.result === '1-0') === (this.color === 'w') ? 1 : 0;
    const title = m.reason === 'abort' ? 'Game aborted' : score === 1 ? 'You won! 🎉' : score === 0 ? 'You lost' : 'Draw';
    const d = this.mode === 'p2p' ? null : m.deltas && m.deltas[this.color];  // no ratings for friendly peer-to-peer games
    modal(`<div class="result-modal"><h2>${title}</h2><p class="muted">by ${esc(m.reason)} · ${m.result.replace('1/2-1/2', '½-½')}</p>
      ${d != null ? `<div class="rating-change ${d >= 0 ? 'up' : 'down'}">Online rating ${m.ratings[this.color]} <b>${d >= 0 ? '+' : ''}${d}</b></div>` : ''}
      <div class="col gap">${this.record ? '<button class="btn primary big" data-a="review">⭐ Game Review</button>' : ''}<div class="row gap"><button class="btn" data-a="rematch">↻ Rematch</button><button class="btn" data-a="lobby">Lobby</button></div></div></div>`, {
      onOpen: (card, close) => card.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        close();
        this.action(a);
      }),
    });
    this.renderPanel();
  }

  updateOpening() {
    const el = this.view.panel.querySelector('.opening-name');
    if (!el) return;
    const o = findOpening(this.view.chess.history());
    el.textContent = o ? `${o.eco} · ${o.name}` : '';
  }

  async action(a, data) {
    switch (a) {
      case 'seek': this.send({ type: 'seek', tc: this.tc }); break;
      case 'cancel': this.send({ type: 'cancelSeek' }); this.state = 'lobby'; this.renderPanel(); break;
      case 'private': this.send({ type: 'createPrivate', tc: this.tc }); break;
      case 'accept': this.send({ type: 'acceptSeek', id: data }); break;
      case 'copy': copyText(this.inviteUrl()); break;
      case 'resign':
        if (settings().confirmResign && !(await confirmDialog(this.view.moves.length < 2 ? 'Abort this game?' : 'Resign this game?', 'Yes'))) return;
        this.send({ type: 'resign' });
        break;
      case 'draw': this.send({ type: 'offerDraw' }); this.drawOffered = false; this.renderActions(); break;
      case 'decline': this.send({ type: 'declineDraw' }); this.drawOffered = false; this.renderActions(); break;
      case 'rematch': this.send({ type: 'rematch' }); toast('Rematch requested'); break;
      case 'lobby':
        if (this.p2pRoom) {
          // a guest goes back to their own lobby, where they can invite someone themselves
          this.p2pRoom = null; this.ws.onclose = null; this.ws.close();
          this.state = 'connecting'; this.view.setClock(null); this.view.reset(new Chess()); this.renderPanel(); this.connect();
          break;
        }
        this.send({ type: 'leave' }); this.state = 'lobby'; this.view.setClock(null); this.view.reset(new Chess()); this.renderPanel(); break;
      case 'review': if (this.record) this.app.openReview(this.record); break;
      case 'retry': this.state = 'connecting'; this.renderPanel(); this.connect(); break;
      default: break;
    }
  }

  inviteUrl() {
    const code = this.mode === 'p2p' && this.ws && this.ws.room ? `${this.ws.room}~${this.privateCode}` : this.privateCode;
    return `${location.origin}${location.pathname}#/online/${code}`;
  }

  // ---------- panel ----------
  renderPanel() {
    const p = this.view.panel;
    const s = this.state;
    if (s === 'connecting') {
      p.innerHTML = `<div class="panel-head"><div class="panel-title">🌐 Play Online</div></div><div class="center-box"><span class="dots"><i></i><i></i><i></i></span><p>${this.p2pRoom ? 'Connecting to your friend…' : 'Connecting…'}</p></div>`;
      return;
    }
    if (s === 'offline') {
      p.innerHTML = `<div class="panel-head"><div class="panel-title">🌐 Play Online</div></div>
        <div class="center-box">
          ${this.offlineReason === 'host-gone'
            ? `<p><b>That game isn't open any more.</b></p><p class="muted small">Your friend has to keep CammyChess open in their browser for the invite to work. Ask them for a new link.</p>`
            : `<p><b>Couldn't connect.</b></p><p class="muted small">Online play needs an internet connection. Everything else (bots, puzzles, analysis, review) works offline.</p>`}
          <button class="btn primary" data-a="retry">Try again</button>
        </div>`;
      p.querySelector('[data-a=retry]').onclick = () => this.action('retry');
      return;
    }
    if (s === 'playing') { this.renderGamePanel(); return; }
    // lobby / seeking / private
    p.innerHTML = `
      <div class="panel-head"><div class="panel-title">🌐 Play Online</div><div class="panel-sub online-count"></div></div>
      ${s === 'seeking' ? `<div class="center-box"><span class="dots"><i></i><i></i><i></i></span><p>Searching for an opponent (${esc(this.tc)})…</p><button class="btn" data-a="cancel">Cancel</button></div>` : ''}
      ${s === 'private' ? `<div class="center-box"><p><b>Invite a friend</b></p><p class="muted small">Send them this link. The game starts when they open it.</p><div class="field-row"><input class="input mono" readonly value="${esc(this.inviteUrl())}"><button class="btn sm" data-a="copy">Copy</button></div><button class="btn ghost" data-a="cancel">Cancel</button></div>` : ''}
      ${s === 'lobby' ? `
        <label class="field-label">Time control</label>
        <div class="tc-grid compact">${ONLINE_TCS.map((t) => `<button data-tc="${t.id}" class="${t.id === this.tc ? 'on' : ''}"><b>${t.label}</b><small>${t.cat}</small></button>`).join('')}</div>
        ${this.mode === 'p2p' ? `<button class="btn primary big" data-a="private">🔗 Challenge a friend (invite link)</button>
        <p class="muted small">Your friend's browser connects straight to yours. Keep this tab open while you play.</p>` : `<button class="btn primary big" data-a="seek">⚡ Quick pairing</button>
        <button class="btn" data-a="private">🔗 Challenge a friend (invite link)</button>`}` : ''}
      ${this.mode === 'p2p' ? '' : `<label class="field-label">Open challenges</label>
      <div class="seek-list"></div>`}
      <p class="muted small">You are <b>${esc(this.me?.name || getProfile().name)}</b>${this.mode === 'p2p' ? '' : ` · online rating ${this.me?.rating ?? 1200}`}</p>`;
    p.onclick = (e) => {
      const tc = e.target.closest('[data-tc]')?.dataset.tc;
      if (tc) { this.tc = tc; this.renderPanel(); return; }
      const acc = e.target.closest('[data-seek]')?.dataset.seek;
      if (acc) { this.action('accept', acc); return; }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a) this.action(a);
    };
    this.renderLobbyLists();
  }

  renderLobbyLists() {
    const p = this.view.panel;
    const cnt = p.querySelector('.online-count');
    if (cnt) cnt.textContent = this.mode === 'p2p' ? 'Direct connection' : `${this.lobby.online} online · ${this.lobby.playing} playing`;
    const list = p.querySelector('.seek-list');
    if (!list) return;
    const mine = this.me && this.me.name;
    const seeks = (this.lobby.seeks || []);
    list.innerHTML = seeks.length ? seeks.map((s) => `
      <div class="seek-row"><span>${esc(s.name)} <small class="muted">(${s.rating})</small></span><span>${esc(s.tc)}</span>
      ${s.name === mine && this.state === 'seeking' ? '<span class="muted small">you</span>' : `<button class="btn sm" data-seek="${esc(s.id)}">Play</button>`}</div>`).join('')
      : '<div class="muted small">No open challenges. Create one with Quick pairing!</div>';
  }

  renderGamePanel() {
    const p = this.view.panel;
    p.onclick = null;
    p.innerHTML = `
      <div class="panel-head"><div class="panel-title">🌐 Online · ${esc(this.game.tc)}</div><div class="opening-name muted small"></div></div>
      <div class="movelist"></div>
      <div class="chat"><div class="chat-log"></div><form class="chat-form"><input class="input" maxlength="200" placeholder="Say something nice…" aria-label="Chat message"><button class="btn sm">Send</button></form></div>
      <div class="panel-actions"></div>`;
    this.view.setMoveListEl(p.querySelector('.movelist'));
    p.querySelector('.chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = e.target.querySelector('input');
      if (input.value.trim()) this.send({ type: 'chat', text: input.value });
      input.value = '';
    });
    p.querySelector('.panel-actions').addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a) this.action(a);
    });
    this.updateOpening();
    this.renderChat();
    this.renderActions();
  }

  renderChat() {
    const el = this.view.panel.querySelector('.chat-log');
    if (!el) return;
    el.innerHTML = this.chat.map((c) => `<div class="chat-line"><b class="${c.color === 'w' ? 'cw' : 'cb'}">${esc(c.from)}:</b> ${esc(c.text)}</div>`).join('') || '<div class="muted small">Chat with your opponent</div>';
    el.scrollTop = el.scrollHeight;
  }

  renderActions() {
    const el = this.view.panel.querySelector('.panel-actions');
    if (!el) return;
    if (this.over) {
      el.innerHTML = `${this.rematchOffered ? '<div class="offer">Opponent wants a rematch!</div>' : ''}${this.opponentLeft ? '<div class="muted small">Opponent left the game</div>' : ''}
        ${this.record ? '<button class="btn primary" data-a="review">⭐ Game Review</button>' : ''}
        <div class="row gap"><button class="btn" data-a="rematch" ${this.opponentLeft ? 'disabled' : ''}>↻ Rematch</button><button class="btn" data-a="lobby">Lobby</button></div>`;
      return;
    }
    el.innerHTML = `${this.drawOffered ? '<div class="offer">Draw offered <button class="btn sm" data-a="draw">Accept</button><button class="btn sm ghost" data-a="decline">Decline</button></div>' : ''}
      <div class="row gap"><button class="btn" data-a="draw">½ Offer draw</button><button class="btn danger" data-a="resign">${this.view.moves.length < 2 ? '✕ Abort' : '⚑ Resign'}</button></div>`;
  }
}
