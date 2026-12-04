// Promise-based wrapper around the engine Web Worker.
let seq = 0;

export class Engine {
  constructor() { this._spawn(); }

  _spawn() {
    this.worker = new Worker(new URL('./engine-worker.js', import.meta.url), { type: 'module' });
    this.pending = new Map();
    this.busy = false;
    this.worker.onmessage = (e) => {
      const msg = e.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'info' || msg.type === 'review-progress') { p.onInfo && p.onInfo(msg); return; }
      this.pending.delete(msg.id);
      this.busy = this.pending.size > 0;
      if (msg.type === 'error') p.reject(new Error(msg.error)); else p.resolve(msg);
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'engine error'));
      this.pending.clear();
      this.busy = false;
    };
  }

  // Abort whatever is running (searches are synchronous inside the worker).
  stop() {
    if (!this.busy) return;
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('stopped'));
    this._spawn();
  }

  _send(msg, onInfo) {
    const id = ++seq;
    this.busy = true;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onInfo });
      this.worker.postMessage({ ...msg, id });
    });
  }

  // history: FENs of earlier positions in the game (not including `fen`)
  botMove(fen, bot, history, maxTimeMs) { return this._send({ type: 'bot', fen, bot, history, maxTimeMs }).then((m) => m.move); }
  analyze(fen, { timeMs = 4000, depth = 20, onInfo } = {}) { return this._send({ type: 'analyze', fen, timeMs, depth }, onInfo); }
  review(fens, { depth = 5, timeMs = 500, onProgress } = {}) { return this._send({ type: 'review', fens, depth, timeMs }, onProgress); }
  terminate() { this.worker.terminate(); }
}
