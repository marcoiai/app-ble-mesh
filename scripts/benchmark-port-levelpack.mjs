// Benchmark isolated from MeshNode. Run from repo root:
// node --experimental-strip-types scripts/benchmark-port-levelpack.mjs 100000
// node --max-old-space-size=4096 --experimental-strip-types scripts/benchmark-port-levelpack.mjs 1000000
import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';
import { levelPack, levelUnpack } from '../src/mesh-core/mesh/levelpack.ts';

const count = Number(process.argv[2] ?? 100000);
if (!Number.isSafeInteger(count) || count < 1 || count > 1000000) throw new Error('count must be 1..1000000');
const enc = new TextEncoder();
const dec = new TextDecoder();
const baseTs = 1790000000000;

function generate(n) {
  return Array.from({ length: n }, (_, i) => ({
    eventId: 10000000 + i,
    containerId: 800000 + (i % 20000),
    ts: baseTs + 1500 * i,
    terminal: ['T1', 'T2', 'T3'][i % 3],
    equipment: ['RTG-01', 'RTG-02', 'RS-05', 'QC-08'][i % 4],
    status: ['GATE_IN', 'YARD_MOVE', 'LOADED', 'GATE_OUT'][i % 4],
    weightKg: 18000 + ((i * 17) % 18000),
  }));
}
class Writer {
  constructor() { this.a = []; }
  b(n) { this.a.push(n & 255); }
  u(n) {
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('invalid unsigned integer: ' + n);
    while (n >= 128) { this.b((n % 128) | 128); n = Math.floor(n / 128); }
    this.b(n);
  }
  z(n) { this.u(n < 0 ? -2 * n - 1 : 2 * n); }
  s(s) { const b = enc.encode(s); this.u(b.length); for (const v of b) this.b(v); }
  done() { return Uint8Array.from(this.a); }
}
class Reader {
  constructor(b) { this.b = b; this.p = 0; }
  byte() { if (this.p >= this.b.length) throw new Error('unexpected EOF'); return this.b[this.p++]; }
  u() {
    let n = 0, factor = 1;
    while (true) {
      const b = this.byte();
      n += (b & 127) * factor;
      if (!Number.isSafeInteger(n)) throw new Error('integer overflow');
      if (!(b & 128)) return n;
      factor *= 128;
      if (factor > 2 ** 56) throw new Error('varint overflow');
    }
  }
  z() { const n = this.u(); return n % 2 ? -(n + 1) / 2 : n / 2; }
  s() { const len = this.u(); if (this.p + len > this.b.length) throw new Error('unexpected EOF'); const s = dec.decode(this.b.subarray(this.p, this.p + len)); this.p += len; return s; }
}
function batchEncode(rows) {
  const w = new Writer();
  for (const c of [0x4c, 0x50, 0x42, 0x31]) w.b(c); // LPB1
  w.u(rows.length);
  const fields = ['terminal', 'equipment', 'status'];
  const dicts = fields.map(f => [...new Set(rows.map(r => r[f]))]);
  const index = dicts.map(d => new Map(d.map((s, i) => [s, i])));
  for (const d of dicts) { w.u(d.length); for (const s of d) w.s(s); }
  let prevId = 0, prevContainer = 0, prevTs = 0;
  for (const r of rows) {
    w.z(r.eventId - prevId); prevId = r.eventId;
    w.z(r.containerId - prevContainer); prevContainer = r.containerId;
    w.z(r.ts - prevTs); prevTs = r.ts;
    w.u(index[0].get(r.terminal)); w.u(index[1].get(r.equipment)); w.u(index[2].get(r.status));
    w.u(r.weightKg);
  }
  return w.done();
}
function batchDecode(bytes) {
  const r = new Reader(bytes);
  if ([0x4c, 0x50, 0x42, 0x31].some(x => r.byte() !== x)) throw new Error('wrong batch version');
  const n = r.u();
  const dicts = Array.from({ length: 3 }, () => Array.from({ length: r.u() }, () => r.s()));
  const rows = []; let eventId = 0, containerId = 0, ts = 0;
  for (let i = 0; i < n; ++i) {
    eventId += r.z(); containerId += r.z(); ts += r.z();
    const terminal = dicts[0][r.u()], equipment = dicts[1][r.u()], status = dicts[2][r.u()];
    const weightKg = r.u();
    if ([terminal, equipment, status].some(x => x === undefined)) throw new Error('invalid dictionary index');
    rows.push({ eventId, containerId, ts, terminal, equipment, status, weightKg });
  }
  if (r.p !== bytes.length) throw new Error('trailing bytes');
  return rows;
}
function timed(fn) {
  const t0 = performance.now();
  const value = fn();
  return { ms: +(performance.now() - t0).toFixed(1), value };
}
function assertSame(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error('roundtrip mismatch');
}
console.log('Generating synthetic port events:', count);
const rows = generate(count);
const json = timed(() => enc.encode(JSON.stringify(rows)));
const lp = timed(() => levelPack(rows));
const batch = timed(() => batchEncode(rows));
const jgz = timed(() => gzipSync(json.value));
const lpgz = timed(() => gzipSync(lp.value));
const bgz = timed(() => gzipSync(batch.value));
const lpDecode = timed(() => levelUnpack(lp.value));
assertSame(rows, lpDecode.value);
const batchDecoded = timed(() => batchDecode(batch.value));
assertSame(rows, batchDecoded.value);
const results = [
  ['JSON', json],
  ['JSON + GZIP', jgz],
  ['LevelPack', lp],
  ['LevelPack + GZIP', lpgz],
  ['Batch LPB1', batch],
  ['Batch LPB1 + GZIP', bgz],
];
console.log('\nFormat                   Bytes     vs JSON    Encode ms');
for (const [name, entry] of results) console.log(
  name.padEnd(23),
  String(entry.value.length).padStart(10),
  ((100 * entry.value.length / json.value.length).toFixed(1) + '%').padStart(10),
  String(entry.ms).padStart(11),
);
console.log('\nRoundtrip validated (LevelPack, Batch LPB1)');
console.log('Decode ms:', { LevelPack: lpDecode.ms, BatchLPB1: batchDecoded.ms });
console.log('Heap used MiB:', +(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1));
console.log('NOTE: Times are single-run development measurements, not statistically valid latency benchmarks.');
