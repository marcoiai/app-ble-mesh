import assert from 'node:assert/strict';
import test from 'node:test';
import { MeshNode } from '../dist/mesh-core/mesh/node.js';
import { encode, decode } from '../dist/mesh-core/mesh/codec.js';
import { LoopbackHub, LoopbackTransport } from '../dist/mesh-core/mesh/transports/loopback.js';

const wait = (ms = 300) => new Promise(resolve => setTimeout(resolve, ms));
const KEY = 'c6'.repeat(32);

function setup(keyA = KEY, keyB = KEY) {
  const hub = new LoopbackHub();
  const a = new MeshNode({ id: 'A', label: 'A', heartbeatMs: 60000 });
  const b = new MeshNode({ id: 'B', label: 'B', heartbeatMs: 60000 });
  if (keyA) a.setSecret(keyA);
  if (keyB) b.setSecret(keyB);
  const ta = new LoopbackTransport(hub, 'A');
  const tb = new LoopbackTransport(hub, 'B');
  a.addTransport(ta);
  b.addTransport(tb);
  const wire = [];
  tb.on('frame', ({ frame }) => {
    try { wire.push(decode(frame)); } catch { /* malformed frames */ }
  });
  return { a, b, ta, tb, hub, wire, async start() {
    await Promise.all([a.start(), b.start()]);
    hub.link('A', 'B');
    await wait(60);
  }, async stop() { await Promise.all([a.stop(), b.stop()]); } };
}

test('fail closed: application send without a key never reaches a carrier', async () => {
  const t = setup(null, null);
  await t.start();
  try {
    assert.throws(() => t.a.send('B', 'chat.say', { text: 'secret' }), /encryption key missing/);
    assert.throws(() => t.a.setSecret(null), /encryption key is required/);
    assert.equal(t.wire.filter(env => env.type === 'chat.say').length, 0);
  } finally { await t.stop(); }
});

test('encryption required on wire, plaintext downgrade rejected', async () => {
  const t = setup();
  await t.start();
  try {
    const delivered = [];
    t.b.on('chat.say', ctx => delivered.push(ctx.body.text));
    t.a.send('B', 'chat.say', { text: 'protected' });
    await wait(800);
    const encrypted = t.wire.find(env => env.type === 'chat.say');
    assert.equal(encrypted?.enc, true);
    assert.equal(JSON.stringify(encrypted).includes('protected'), false);
    assert.deepEqual(delivered, ['protected']);
    t.tb.receive(encode({ v: 1, id: crypto.randomUUID(), type: 'chat.say', from: 'A', to: 'B', ttl: 2, path: ['A'], ts: Date.now(), body: { text: 'downgrade' } }), 'A');
    await wait(50);
    assert.deepEqual(delivered, ['protected']);
  } finally { await t.stop(); }
});

test('tampered authenticated envelope metadata and wrong group key cannot deliver', async () => {
  const t = setup();
  await t.start();
  try {
    let delivered = 0;
    t.b.on('chat.say', () => { delivered++; });
    t.a.send('B', 'chat.say', { text: 'message' });
    await wait(800);
    assert.equal(delivered, 1);
    const original = t.wire.find(env => env.type === 'chat.say');
    const tampered = { ...original, id: crypto.randomUUID(), type: 'chat.say', from: 'impostor' };
    t.tb.receive(encode(tampered), 'A');
    await wait(350);
    assert.equal(delivered, 1);
  } finally { await t.stop(); }

  const wrong = setup(KEY, 'f1'.repeat(32));
  await wrong.start();
  try {
    let delivered = 0;
    wrong.b.on('chat.say', () => { delivered++; });
    wrong.a.send('B', 'chat.say', { text: 'not for B' });
    await wait(800);
    assert.equal(delivered, 0);
  } finally { await wrong.stop(); }
});
