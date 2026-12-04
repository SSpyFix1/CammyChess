// Camera access and the frame loop: grabs frames, extracts square
// descriptors and reports when the board has gone still after movement
// (a hand reached in, moved a piece and left).
import { buildSampler, extractFeatures, averageFeatures, gridDiffs, kthLargest } from './vision.js';

const PROC_MAX = 480;      // frames are scaled so their longest side is this
const FPS = 8;
const STILL_FRAMES = 6;    // ~0.75 s without movement counts as still

export function cameraSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

export class CameraFeed {
  constructor() {
    this.video = document.createElement('video');
    this.video.setAttribute('playsinline', '');
    this.video.muted = true;
    this.video.autoplay = true;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.stream = null;
    this.sampler = null;
    this.corners = null;       // normalised [0..1] clockwise from top-left
    this.motionBase = 9;       // movement threshold (descriptor units)
    this.onFrame = null;       // (features, motion) every processed frame
    this.onStill = null;       // (averaged features) once the board settles after movement
    this.onMotion = null;      // () when movement starts
    this.onTurned = null;      // ({ from, to, corners }) when the picture switches between portrait and landscape
    this.shouldRun = () => true; // processing pauses while this returns false
    this._timer = null;
    this._prev = null;
    this._still = [];
    this._moving = true;       // report the first still period after start
    this._lastFeatures = null;
  }

  async start(deviceId) {
    this.stop();
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
    const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    await this._attach(stream);
    this.remote = false;
    const track = stream.getVideoTracks()[0];
    this.deviceId = track && track.getSettings ? track.getSettings().deviceId : deviceId;
  }

  // Use a stream from elsewhere (a phone sending its camera). The sender owns its tracks.
  async startStream(stream) {
    this.stop();
    await this._attach(stream);
    this.remote = true;
    this.deviceId = 'phone';
  }

  async _attach(stream) {
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    await new Promise((resolve) => {
      if (this.video.videoWidth) resolve();
      else this.video.addEventListener('loadedmetadata', resolve, { once: true });
    });
    this._resize();
    this._loop();
  }

  stop() {
    clearTimeout(this._timer);
    this._timer = null;
    if (this.stream && !this.remote) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.remote = false;
  }

  get running() { return !!this.stream; }

  static async listCameras() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === 'videoinput');
    } catch { return []; }
  }

  _resize() {
    const vw = this.video.videoWidth || 640, vh = this.video.videoHeight || 480;
    const s = Math.min(1, PROC_MAX / Math.max(vw, vh));
    const w = Math.round(vw * s), h = Math.round(vh * s);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      // the picture turned between portrait and landscape (a phone rotated): the corners no longer fit
      const from = [this.canvas.width, this.canvas.height];
      const corners = this.corners;
      const turned = from[0] > 0 && (from[0] > from[1]) !== (w > h);
      this.canvas.width = w;
      this.canvas.height = h;
      if (this.corners) this.setCorners(this.corners);
      if (turned && this.onTurned) this.onTurned({ from, to: [w, h], corners });
    }
  }

  // corners: four normalised [x, y] points, clockwise from top-left
  setCorners(corners) {
    this.corners = corners;
    const { width: w, height: h } = this.canvas;
    this.sampler = corners ? buildSampler(corners.map(([x, y]) => [x * w, y * h]), w, h) : null;
    this._prev = null;
    this._still = [];
    this._moving = true;
  }

  grab() {
    if (!this.video.videoWidth) return null;
    this._resize();
    this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
    return this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
  }

  // Descriptors for the current frame (null if not calibrated).
  features() {
    const img = this.grab();
    if (!img || !this.sampler) return null;
    return extractFeatures(img.data, this.sampler);
  }

  // Average of the most recent still frames, or a fresh frame.
  stillFeatures() {
    if (this._still.length >= 2) return averageFeatures(this._still);
    return this._lastFeatures || this.features();
  }

  _loop() {
    const t0 = performance.now();
    try { this._process(); } catch (e) { console.error(e); }
    const wait = Math.max(10, 1000 / FPS - (performance.now() - t0));
    this._timer = setTimeout(() => this._loop(), wait);
  }

  _process() {
    if (!this.sampler || document.hidden || !this.shouldRun()) { this._paused = true; return; }
    if (this._paused) {
      // the board may have changed while we weren't looking: check it once it's still
      this._paused = false;
      this._moving = true;
      this._still = [];
    }
    const f = this.features();
    if (!f) return;
    this._lastFeatures = f;
    let motion = 0;
    if (this._prev) {
      // the 3rd most changed square: a hand covers several squares, while
      // one flickering square should not count as movement
      motion = kthLargest(gridDiffs(this._prev, f), 3);
    }
    this._prev = f;
    this.onFrame && this.onFrame(f, motion);
    if (motion > this.motionBase) {
      if (!this._moving) { this._moving = true; this.onMotion && this.onMotion(); }
      this._still = [];
      return;
    }
    this._still.push(f);
    if (this._still.length > STILL_FRAMES) this._still.shift();
    if (this._moving && this._still.length >= STILL_FRAMES) {
      this._moving = false;
      this.onStill && this.onStill(averageFeatures(this._still));
    }
  }
}
