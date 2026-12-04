// Phone camera page (#/phonecam/<code>): turns a phone into the camera for a
// Real Board game running on a computer. Opened by scanning the QR code the
// computer shows, or by typing its pairing code.
import { esc } from '../game-view.js';
import { PhoneSender, normalizeCode, phoneLinkSupported, PUBLIC_BASE } from '../vision/phonelink.js';

let current = null;

export function closePhoneCam() {
  if (!current) return;
  current.destroy();
  current = null;
}

export function openPhoneCam(code) {
  closePhoneCam();
  let raw = code || '';
  try { raw = decodeURIComponent(raw); } catch { /* keep as is */ }
  current = new PhoneCamPage(normalizeCode(raw));
  current.mount();
}

class PhoneCamPage {
  constructor(code) {
    this.code = code;
    this.sender = null;
    this.wakeLock = null;
    this.root = document.createElement('div');
    this.root.className = 'phonecam';
    this.onVisible = () => this.visibilityChanged();
  }

  mount() {
    document.body.appendChild(this.root);
    document.body.classList.add('phonecam-on');
    document.addEventListener('visibilitychange', this.onVisible);
    if (!this.code) return this.renderCodeEntry();
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return this.renderInsecure();
    if (!phoneLinkSupported()) return this.renderMessage('This browser can\'t send video to another device. Try the latest Chrome or Safari.');
    this.renderLive();
    this.start();
  }

  destroy() {
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.sender) this.sender.close();
    this.sender = null;
    if (this.wakeLock) { this.wakeLock.release().catch(() => {}); this.wakeLock = null; }
    this.root.remove();
    document.body.classList.remove('phonecam-on');
  }

  renderMessage(html) {
    this.root.innerHTML = `<div class="pc-card"><h2>📱 Phone camera</h2><p>${html}</p><p><a class="btn ghost" href="#/home">Back to CammyChess</a></p></div>`;
  }

  renderInsecure() {
    const url = `${PUBLIC_BASE}#/phonecam/${this.code}`;
    this.renderMessage(`Your browser only allows the camera on secure (https) pages, and this one isn't.<br><br><a class="btn primary" href="${url}">Open the secure page</a>`);
  }

  renderCodeEntry(error = '') {
    this.root.innerHTML = `
      <form class="pc-card pc-code">
        <h2>📱 Use this phone as the camera</h2>
        <p class="muted">On your computer, open <b>Real Board</b>, choose <b>My phone</b> as the camera, then scan the QR code it shows, or type its code here.</p>
        <input class="input" name="code" placeholder="abcd-1234" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="12" inputmode="text">
        ${error ? `<div class="cs-alert bad">${esc(error)}</div>` : ''}
        <button class="btn primary big" type="submit">Connect</button>
        <a class="btn ghost" href="#/home">Cancel</a>
      </form>`;
    const form = this.root.querySelector('form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = normalizeCode(form.code.value);
      if (!code) { this.renderCodeEntry('The code has 8 letters and numbers, like abcd-1234.'); return; }
      location.hash = `#/phonecam/${code}`;
    });
    setTimeout(() => form.code.focus(), 50);
  }

  renderLive() {
    this.root.innerHTML = `
      <div class="pc-live">
        <video playsinline muted autoplay></video>
        <div class="pc-top"><span class="pc-pill">Starting camera…</span></div>
        <div class="pc-note hidden"></div>
        <div class="pc-bottom">
          <div class="pc-tip muted small">Put the phone on a stand where it sees the whole board and <b>lock its screen rotation</b> before you set the corners. Keep this page open during the game.</div>
          <button class="btn pc-lock hidden">🔒 Keep this orientation</button>
          <div class="row gap">
            <select class="input pc-select hidden" aria-label="Camera"></select>
            <a class="btn ghost" href="#/home">Stop</a>
          </div>
        </div>
      </div>`;
    this.video = this.root.querySelector('video');
    this.pill = this.root.querySelector('.pc-pill');
    this.select = this.root.querySelector('.pc-select');
    this.select.addEventListener('change', () => this.switchCamera(this.select.value));
    // if the phone rotates, the picture switches between portrait and landscape and the computer has to find the board again
    this.shape = null;
    this.video.addEventListener('resize', () => {
      const { videoWidth: w, videoHeight: h } = this.video;
      if (!w || !h) return;
      const shape = w > h ? 'landscape' : 'portrait';
      if (this.shape && shape !== this.shape) this.showNote('⚠️ The phone turned. Keep it still and lock its rotation, or the computer may lose the board.');
      this.shape = shape;
    });
    const lock = this.root.querySelector('.pc-lock');
    const canLock = screen.orientation && typeof screen.orientation.lock === 'function' && document.fullscreenEnabled;
    lock.classList.toggle('hidden', !canLock);
    lock.addEventListener('click', () => this.lockOrientation(lock));
  }

  // Android browsers can hold the current orientation while the page is fullscreen.
  async lockOrientation(btn) {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await screen.orientation.lock(screen.orientation.type.startsWith('portrait') ? 'portrait' : 'landscape');
      btn.textContent = '🔒 Orientation locked';
      btn.disabled = true;
      document.addEventListener('fullscreenchange', () => {
        if (document.fullscreenElement) return;
        btn.textContent = '🔒 Keep this orientation';
        btn.disabled = false;
      }, { once: true });
    } catch {
      btn.textContent = "Couldn't lock it: turn on rotation lock in your phone's settings";
      btn.disabled = true;
    }
  }

  setPill(text, kind = '') {
    if (!this.pill) return;
    this.pill.textContent = text;
    this.pill.className = 'pc-pill ' + kind;
  }

  async start() {
    const sender = new PhoneSender(this.code);
    this.sender = sender;
    sender.onState = (s, detail) => this.stateChanged(s, detail);
    sender.onNote = (text) => this.showNote(text);
    try {
      await sender.openCamera();
    } catch (err) {
      this.cameraError(err);
      return;
    }
    this.video.srcObject = sender.stream;
    this.video.play().catch(() => {});
    this.listCameras();
    this.keepAwake();
    try {
      await sender.start();
    } catch (err) {
      if (sender !== this.sender) return;
      this.setPill('Can\'t reach the pairing service. Check your internet connection.', 'bad');
      setTimeout(() => { if (sender === this.sender && !sender.closed) { sender.close(); this.start(); } }, 5000);
    }
  }

  cameraError(err) {
    const blocked = err && err.name === 'NotAllowedError';
    this.root.querySelector('.pc-live').innerHTML = `<div class="pc-card"><h2>📱 Phone camera</h2>
      <p>${blocked ? 'Camera access was blocked. Allow the camera for this site (in the address bar or your browser settings), then try again.' : 'No camera could be opened. ' + esc(err && err.message ? err.message : '')}</p>
      <button class="btn primary big" data-retry>Try again</button> <a class="btn ghost" href="#/home">Cancel</a></div>`;
    this.root.querySelector('[data-retry]').onclick = () => { this.renderLive(); this.start(); };
  }

  stateChanged(s) {
    const text = {
      relay: ['Connecting…', ''],
      waiting: ['Waiting for your computer… Keep Real Board open there.', 'warn'],
      connecting: ['Connecting to your computer…', 'warn'],
      connected: ['✓ Connected to your computer. The board and moves are shown there.', 'ok'],
      lost: ['Connection lost, reconnecting…', 'bad'],
      'host-left': ['The computer closed the camera. Open Real Board there to reconnect.', 'warn'],
    }[s];
    if (text) this.setPill(...text);
    if (s === 'connected') this.root.querySelector('.pc-tip')?.classList.add('hidden');
  }

  showNote(text) {
    const el = this.root.querySelector('.pc-note');
    if (!el || !text) return;
    el.textContent = text;
    el.classList.remove('hidden');
    if (text.startsWith('✓')) this.setPill(text, 'ok');
  }

  async listCameras() {
    try {
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const track = this.sender.stream.getVideoTracks()[0];
      const current = track && track.getSettings ? track.getSettings().deviceId : '';
      this.select.innerHTML = cams.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === current ? 'selected' : ''}>${esc(d.label || `Camera ${i + 1}`)}</option>`).join('');
      this.select.classList.toggle('hidden', cams.length < 2);
    } catch { /* no list */ }
  }

  async switchCamera(deviceId) {
    try {
      await this.sender.openCamera(deviceId);
      this.video.srcObject = this.sender.stream;
      this.video.play().catch(() => {});
    } catch { this.setPill('Could not open that camera', 'bad'); }
  }

  async keepAwake() {
    try { if (navigator.wakeLock && !this.wakeLock) this.wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not allowed */ }
    if (this.wakeLock) this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
  }

  // Phones may stop the camera while the page is hidden; restart it on return.
  async visibilityChanged() {
    if (document.hidden || !this.sender || this.sender.closed) return;
    this.keepAwake();
    const track = this.sender.stream && this.sender.stream.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') {
      try {
        await this.sender.openCamera(this.select.value || undefined);
        this.video.srcObject = this.sender.stream;
        this.video.play().catch(() => {});
      } catch (err) { this.cameraError(err); return; }
    }
    if (!this.sender.connected) this.sender.reoffer(true);
  }
}
