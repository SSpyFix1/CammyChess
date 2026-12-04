// Serverless online play over WebRTC (PeerJS), for static hosting such as Netlify or Vercel.
// The inviting player's browser runs the same game hub the Node server runs; the friend's browser
// connects straight to it. Both transports look like a WebSocket to OnlineController.
import { createHub } from './hub.js';

const PREFIX = 'cammychess-';

// Signaling server. Defaults to the free PeerJS cloud; override with
// localStorage['cammychess.peer'] = '{"host":"…","port":443,"path":"/","secure":true}'
function peerOptions() {
  try { return { debug: 0, ...JSON.parse(localStorage.getItem('cammychess.peer') || '{}') }; } catch { return { debug: 0 }; }
}

let peerLib = null;
function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerLib) {
    peerLib = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL('../vendor/peerjs.min.js', import.meta.url).href;
      s.onload = () => resolve(window.Peer);
      s.onerror = () => { peerLib = null; reject(new Error('Could not load PeerJS')); };
      document.head.appendChild(s);
    });
  }
  return peerLib;
}

const roomId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('');
const later = (fn) => setTimeout(fn, 0);

// Minimal WebSocket-like object. readyState: 0 connecting, 1 open, 3 closed.
class Socket {
  constructor() { this.readyState = 0; this.onopen = this.onmessage = this.onclose = this.onerror = null; }
  _open() { if (this.readyState !== 0) return; this.readyState = 1; this.onopen && this.onopen(); }
  _message(data) { if (this.readyState === 1 && this.onmessage) this.onmessage({ data }); }
  _close(reason) { if (this.readyState === 3) return; this.readyState = 3; this.onclose && this.onclose({ reason }); }
}

// Host: runs the hub, and is itself connected to it through an in-memory loopback.
export class HostSocket extends Socket {
  constructor() {
    super();
    this.room = roomId();
    this.hub = createHub();
    this.remotes = new Set();
    this.local = this.hub.connect({
      send: (text) => later(() => this._message(text)),
      close: () => {},
      get open() { return true; },
    });
    loadPeer().then((Peer) => {
      if (this.readyState === 3) return;
      const peer = this.peer = new Peer(PREFIX + this.room, peerOptions());
      peer.on('open', () => this._open());
      peer.on('connection', (dc) => this._accept(dc));
      peer.on('disconnected', () => { if (this.readyState === 1 && !peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 1000); });
      peer.on('error', (e) => {
        if (this.readyState === 0) this._close(e.type || 'error');
      });
    }).catch(() => this._close('load'));
  }
  _accept(dc) {
    const conn = { dc, hubConn: null };
    dc.on('open', () => {
      conn.hubConn = this.hub.connect({
        send: (text) => { try { dc.send(text); } catch { /* ignore */ } },
        close: () => dc.close(),
        get open() { return dc.open; },
      });
      this.remotes.add(conn);
    });
    dc.on('data', (d) => conn.hubConn && typeof d === 'string' && d.length <= 4096 && conn.hubConn.message(d));
    const gone = () => { if (this.remotes.delete(conn)) conn.hubConn.close(); };
    dc.on('close', gone);
    dc.on('error', gone);
  }
  send(text) { if (this.readyState === 1 || this.readyState === 0) later(() => this.local.message(text)); }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    for (const c of this.remotes) try { c.dc.close(); } catch { /* ignore */ }
    this.hub.stop();
    if (this.peer) this.peer.destroy();
  }
}

// Guest: connects to a host's room.
export class GuestSocket extends Socket {
  constructor(room) {
    super();
    this.room = room;
    loadPeer().then((Peer) => {
      if (this.readyState === 3) return;
      const peer = this.peer = new Peer(peerOptions());
      peer.on('open', () => {
        const dc = this.dc = peer.connect(PREFIX + room, { reliable: true });
        dc.on('open', () => this._open());
        dc.on('data', (d) => typeof d === 'string' && this._message(d));
        dc.on('close', () => { this._close('closed'); peer.destroy(); });
        dc.on('error', () => { this._close('error'); peer.destroy(); });
      });
      peer.on('error', (e) => { this._close(e.type === 'peer-unavailable' ? 'host-gone' : (e.type || 'error')); peer.destroy(); });
    }).catch(() => this._close('load'));
  }
  send(text) { if (this.readyState === 1 && this.dc) this.dc.send(text); }
  close() { if (this.readyState === 3) return; this.readyState = 3; if (this.peer) this.peer.destroy(); }
}
