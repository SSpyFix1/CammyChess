// Phone camera link: streams a phone's camera to the computer running the
// game, so the phone can sit on a stand over the board while the board,
// camera view and corner setup are on the computer.
//
// The video goes directly between the two devices over WebRTC. To find each
// other they swap a few short connection messages through a free public relay
// (ntfy.sh), on a channel named after a random pairing code. No video or game
// data goes through the relay.

const RELAY = 'https://ntfy.sh/';
const TOPIC_PREFIX = 'cammychess-cam-';
const CHUNK = 3000; // relay messages stay under 4 KB
const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const CODE_KEY = 'cammychess.phonecam.code';

// The https copy of the app the phone opens when this one can't serve it a camera page.
export const PUBLIC_BASE = 'https://sspyfix1.github.io/CammyChess/';

const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');

export function phoneLinkSupported() {
  return typeof RTCPeerConnection === 'function' && typeof EventSource === 'function';
}

// Pairing codes look like "k7mq-x2pd". Typed codes are forgiving about case, spaces and dashes.
export function normalizeCode(s) {
  const c = String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : null;
}

// The computer keeps its code, so a phone left on the camera page reconnects on its own after a reload.
export function hostCode(fresh = false) {
  let code = null;
  try { code = fresh ? null : normalizeCode(localStorage.getItem(CODE_KEY)); } catch { /* storage off */ }
  if (!code) code = `${rand(4)}-${rand(4)}`;
  try { localStorage.setItem(CODE_KEY, code); } catch { /* storage off */ }
  return code;
}

// Where the phone should go: this site if a phone can open it with camera access, else the public copy.
export function phoneUrl(code) {
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname) || location.hostname.endsWith('.localhost');
  const base = location.protocol === 'https:' && !local ? location.origin + location.pathname : PUBLIC_BASE;
  return `${base}#/phonecam/${code}`;
}

// ---------- relay ----------
// Splits messages into chunks, ignores its own echoes and messages for other peers.
export class Relay {
  constructor(code, id, onMessage) {
    this.topic = TOPIC_PREFIX + code.replace(/[^a-z0-9]/g, '');
    this.id = id;
    this.onMessage = onMessage;
    this.onStatus = null; // (connected: boolean)
    this.seen = new Set();
    this.parts = new Map();
    this.es = null;
  }

  open() {
    return new Promise((resolve, reject) => {
      const es = new EventSource(`${RELAY}${this.topic}/sse`);
      this.es = es;
      const timer = setTimeout(() => reject(new Error('Could not reach the pairing service')), 12000);
      es.addEventListener('open', () => { clearTimeout(timer); this.onStatus && this.onStatus(true); resolve(); });
      es.addEventListener('error', () => { this.onStatus && this.onStatus(false); }); // EventSource retries by itself
      es.addEventListener('message', (e) => this.receiveRaw(e.data));
    });
  }

  close() {
    if (this.es) this.es.close();
    this.es = null;
  }

  // one relay event (the JSON line ntfy sends)
  receiveRaw(raw) {
    let ev;
    try { ev = JSON.parse(raw); } catch { return; }
    if (!ev || ev.event !== 'message' || typeof ev.message !== 'string') return;
    if (this.seen.has(ev.id)) return;
    this.seen.add(ev.id);
    this.receive(ev.message);
  }

  receive(text) {
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (!m || m.f === this.id) return;
    if (m.mid) {
      const got = this.parts.get(m.mid) || [];
      got[m.i] = m.p;
      this.parts.set(m.mid, got);
      if (got.filter((x) => x !== undefined).length < m.n) return;
      this.parts.delete(m.mid);
      this.receive(got.join(''));
      return;
    }
    if (m.to && m.to !== this.id) return;
    this.onMessage && this.onMessage(m);
  }

  // Splits a message into relay-sized texts.
  static encode(msg, id) {
    const text = JSON.stringify({ ...msg, f: id });
    if (text.length <= CHUNK) return [text];
    const mid = rand(10);
    const n = Math.ceil(text.length / CHUNK);
    return Array.from({ length: n }, (_, i) => JSON.stringify({ f: id, mid, i, n, p: text.slice(i * CHUNK, (i + 1) * CHUNK) }));
  }

  async send(msg) {
    for (const body of Relay.encode(msg, this.id)) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(RELAY + this.topic, { method: 'POST', body });
          if (r.ok) break;
        } catch { /* retry */ }
        await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
      }
    }
  }
}

// Resolves once ICE gathering is done (or after a short wait), so one message carries every candidate.
function gathered(pc, ms = 2500) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', check); resolve(); }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

const plainDesc = (d) => ({ type: d.type, sdp: d.sdp });

// ---------- computer side ----------
// Waits for a phone on the pairing code and hands over its video stream.
export class PhoneHost {
  constructor(code = hostCode()) {
    this.code = code;
    this.id = 'h' + rand(8);
    this.pc = null;
    this.peer = null;
    this.stream = null;
    this.onStream = null;  // (MediaStream) whenever a phone (re)connects
    this.onState = null;   // ('waiting' | 'connecting' | 'connected' | 'lost' | 'relay-down', detail)
    this.relay = new Relay(code, this.id, (m) => this.onMessage(m));
    this.relay.onStatus = (ok) => { if (!ok && !this.connected) this.setState('relay-down'); else if (ok && !this.pc) this.setState('waiting'); };
    this.closed = false;
  }

  get connected() { return !!this.pc && this.pc.connectionState === 'connected'; }

  setState(s, detail) { this.state = s; this.onState && this.onState(s, detail); }

  async start() {
    this.setState('waiting');
    await this.relay.open();
    // a phone that's already waiting sends its offer when it hears this
    this.relay.send({ k: 'host' });
  }

  async onMessage(m) {
    if (this.closed) return;
    if (m.k === 'offer' && m.sdp) await this.accept(m);
    else if (m.k === 'bye' && m.f === this.peer) this.setState('lost', 'closed');
  }

  async accept(m) {
    if (this.pc) { this.pc.close(); this.pc = null; }
    this.peer = m.f;
    this.setState('connecting', m.name);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    pc.addEventListener('track', (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      this.stream = stream;
      this.onStream && this.onStream(stream);
    });
    pc.addEventListener('connectionstatechange', () => {
      if (pc !== this.pc) return;
      const s = pc.connectionState;
      if (s === 'connected') this.setState('connected');
      else if (s === 'failed' || s === 'disconnected' || s === 'closed') this.setState('lost', s);
    });
    try {
      await pc.setRemoteDescription(m.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      if (pc !== this.pc) return;
      await this.relay.send({ k: 'answer', to: m.f, oid: m.oid, sdp: plainDesc(pc.localDescription) });
    } catch (err) {
      console.error(err);
      this.setState('lost', 'failed');
    }
  }

  // Asks the phone to show a message (game state, instructions).
  notify(text) {
    if (this.peer) this.relay.send({ k: 'note', to: this.peer, text }).catch(() => {});
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.peer) this.relay.send({ k: 'bye', to: this.peer }).catch(() => {});
    if (this.pc) this.pc.close();
    this.pc = null;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.relay.close();
  }
}

// ---------- phone side ----------
// Opens the camera and offers it to whichever computer is listening on the code.
export class PhoneSender {
  constructor(code) {
    this.code = code;
    this.id = 'p' + rand(8);
    this.stream = null;
    this.pc = null;
    this.onState = null;  // ('relay' | 'waiting' | 'connecting' | 'connected' | 'lost' | 'host-left', detail)
    this.onNote = null;   // (text) messages from the computer
    this.relay = new Relay(code, this.id, (m) => this.onMessage(m));
    // after the relay connection drops and comes back, offer again in case a message was missed
    this.relay.onStatus = (ok) => { if (ok && this._relayOpened && !this.connected) this.reoffer(); if (ok) this._relayOpened = true; };
    this.closed = false;
    this._offering = false;
  }

  get connected() { return !!this.pc && this.pc.connectionState === 'connected'; }

  setState(s, detail) { this.state = s; this.onState && this.onState(s, detail); }

  async openCamera(deviceId) {
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
    const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    const track = stream.getVideoTracks()[0];
    if (track && 'contentHint' in track) track.contentHint = 'detail'; // keep the board sharp rather than smooth
    const old = this.stream;
    this.stream = stream;
    // switch cameras without reconnecting
    const sender = this.pc && this.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender && track) await sender.replaceTrack(track).catch(() => this.reoffer(true));
    if (old) for (const t of old.getTracks()) t.stop();
    return stream;
  }

  async start(deviceId) {
    if (!this.stream) await this.openCamera(deviceId);
    this.setState('relay');
    await this.relay.open();
    await this.offer();
  }

  reoffer(force = false) {
    if (this.closed || this._offering || (!force && this.connected)) return;
    clearTimeout(this._reofferTimer);
    this._reofferTimer = setTimeout(() => this.offer(), 300);
  }

  async offer() {
    if (this.closed || !this.stream || this._offering) return;
    this._offering = true;
    try {
      if (this.pc) this.pc.close();
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      this.pc = pc;
      this.oid = rand(6);
      for (const t of this.stream.getTracks()) pc.addTrack(t, this.stream);
      pc.addEventListener('connectionstatechange', () => {
        if (pc !== this.pc) return;
        const s = pc.connectionState;
        if (s === 'connected') { this.tuneSender(pc); this.setState('connected'); }
        else if (s === 'failed') { this.setState('lost', s); this.reoffer(true); }
        else if (s === 'disconnected') {
          this.setState('lost', s);
          // give a brief network hiccup a chance to recover before starting over
          clearTimeout(this._dropTimer);
          this._dropTimer = setTimeout(() => { if (pc === this.pc && pc.connectionState !== 'connected') this.reoffer(true); }, 5000);
        }
      });
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      if (pc !== this.pc) return;
      const name = /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'phone';
      await this.relay.send({ k: 'offer', oid: this.oid, sdp: plainDesc(pc.localDescription), name });
      this.setState('waiting');
    } catch (err) {
      console.error(err);
      this.setState('lost', 'failed');
    } finally {
      this._offering = false;
    }
  }

  tuneSender(pc) {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (!sender || !sender.getParameters) return;
    try {
      const p = sender.getParameters();
      p.degradationPreference = 'maintain-resolution';
      if (p.encodings && p.encodings[0]) p.encodings[0].maxBitrate = 2_500_000;
      sender.setParameters(p).catch(() => {});
    } catch { /* not supported */ }
  }

  async onMessage(m) {
    if (this.closed) return;
    if (m.k === 'host') {
      // a computer (re)joined: offer again unless already streaming to it
      if (!this.connected) this.reoffer(true);
    } else if (m.k === 'answer' && m.sdp && m.oid === this.oid && this.pc && this.pc.signalingState === 'have-local-offer') {
      this.setState('connecting');
      this.hostId = m.f;
      try { await this.pc.setRemoteDescription(m.sdp); } catch (err) { console.error(err); }
    } else if (m.k === 'note' && m.f === this.hostId) {
      this.onNote && this.onNote(m.text);
    } else if (m.k === 'bye' && m.f === this.hostId) {
      this.setState('host-left');
      if (this.pc) this.pc.close();
      this.pc = null;
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this._reofferTimer);
    clearTimeout(this._dropTimer);
    if (this.hostId) this.relay.send({ k: 'bye', to: this.hostId }).catch(() => {});
    if (this.pc) this.pc.close();
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.relay.close();
  }
}
