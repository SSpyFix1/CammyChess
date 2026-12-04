// Small synthesized sound effects (no audio files needed).
import { settings } from './storage.js';

let ctx;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, { type = 'sine', vol = 0.18, delay = 0, slide } = {}) {
  const a = ac();
  const t = a.currentTime + delay;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function knock(vol = 0.35, freq = 900) {
  const a = ac();
  const t = a.currentTime;
  const len = Math.floor(a.sampleRate * 0.05);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.2;
  const g = a.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(a.destination);
  src.start(t);
}

export function play(kind) {
  if (!settings().sound) return;
  try {
    switch (kind) {
      case 'move': knock(0.5, 1100); break;
      case 'capture': knock(0.7, 600); tone(180, 0.08, { vol: 0.1 }); break;
      case 'check': knock(0.5, 1100); tone(880, 0.12, { type: 'triangle', vol: 0.1, delay: 0.03 }); break;
      case 'castle': knock(0.5, 1100); setTimeout(() => knock(0.4, 1000), 90); break;
      case 'promote': tone(660, 0.1, { vol: 0.12 }); tone(990, 0.15, { vol: 0.12, delay: 0.08 }); break;
      case 'illegal': tone(160, 0.15, { type: 'square', vol: 0.05 }); break;
      case 'start': tone(523, 0.12, { vol: 0.1 }); tone(784, 0.2, { vol: 0.1, delay: 0.1 }); break;
      case 'end': tone(784, 0.15, { vol: 0.1 }); tone(659, 0.15, { vol: 0.1, delay: 0.13 }); tone(523, 0.3, { vol: 0.1, delay: 0.26 }); break;
      case 'correct': tone(660, 0.08, { vol: 0.1 }); tone(880, 0.14, { vol: 0.1, delay: 0.07 }); break;
      case 'wrong': tone(300, 0.2, { type: 'sawtooth', vol: 0.05, slide: 200 }); break;
      case 'lowtime': tone(1200, 0.06, { type: 'square', vol: 0.04 }); break;
      default: break;
    }
  } catch { /* audio unavailable */ }
}

export function moveSound(move) {
  if (!move) return;
  if (move.san && move.san.includes('#')) return play('check');
  if (move.san && move.san.includes('+')) return play('check');
  if (move.promotion) return play('promote');
  if (move.san && move.san.startsWith('O-O')) return play('castle');
  if (move.captured) return play('capture');
  play('move');
}
