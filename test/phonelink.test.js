import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Relay, normalizeCode } from '../js/vision/phonelink.js';

test('pairing codes are normalised from what people type', () => {
  assert.equal(normalizeCode('k7mq-x2pd'), 'k7mq-x2pd');
  assert.equal(normalizeCode(' K7MQ X2PD '), 'k7mq-x2pd');
  assert.equal(normalizeCode('k7mqx2pd'), 'k7mq-x2pd');
  assert.equal(normalizeCode('k7mq-x2p'), null);
  assert.equal(normalizeCode(''), null);
});

// Delivers texts as the relay would: every peer sees every message, in the given order.
function deliver(texts, relay) {
  texts.forEach((t, i) => relay.receiveRaw(JSON.stringify({ id: 'ev' + i + Math.random(), event: 'message', message: t })));
}

test('large messages are split under the relay limit and put back together', () => {
  const got = [];
  const phone = new Relay('k7mq-x2pd', 'p1', (m) => got.push(m));
  const sdp = { type: 'offer', sdp: 'v=0\r\n' + 'a=candidate:1 1 udp 2122260223 192.168.1.20 54321 typ host\r\n'.repeat(200) };
  const texts = Relay.encode({ k: 'answer', to: 'p1', sdp }, 'h1');
  assert.ok(texts.length > 1);
  for (const t of texts) assert.ok(t.length < 4096);
  deliver(texts.reverse(), phone); // chunks may arrive in any order
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].sdp, sdp);
  assert.equal(got[0].f, 'h1');
});

test('peers ignore their own echoes, messages for others and repeats', () => {
  const got = [];
  const host = new Relay('k7mq-x2pd', 'h1', (m) => got.push(m.k));
  deliver(Relay.encode({ k: 'host' }, 'h1'), host);              // own echo
  deliver(Relay.encode({ k: 'answer', to: 'h2' }, 'p1'), host);  // for another computer
  deliver(Relay.encode({ k: 'offer' }, 'p1'), host);             // broadcast from a phone
  const ev = JSON.stringify({ id: 'same', event: 'message', message: Relay.encode({ k: 'bye', to: 'h1' }, 'p1')[0] });
  host.receiveRaw(ev);
  host.receiveRaw(ev);                                            // relay replayed it
  host.receiveRaw(JSON.stringify({ id: 'x', event: 'keepalive' }));
  host.receiveRaw('not json');
  assert.deepEqual(got, ['offer', 'bye']);
});
