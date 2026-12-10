// LPX2: experimental fixed-dictionary SOAP/XML tag codec.
// Only tag names are tokenized. CDATA, comments, PI, DOCTYPE, text, attribute
// values and all original bytes are preserved exactly.
// Both ends MUST use the same LPX2 dictionary/version. No XML DOM required.
const te = new TextEncoder();
const MAGIC = Uint8Array.of(0x4c, 0x50, 0x58, 0x32); // LPX2
const NAMES = [
  'integer', 'string', 'boolean', 'timestamp', 'container', 'movimentacao',
  'terminal', 'equipamento', 'observacao', 'id', 'status', 'codigo',
  'Envelope', 'Header', 'Body', 'Fault', 'item', 'return',
  'ns2:integer', 'ns2:string', 'ns2:boolean', 'ns2:timestamp',
  'ns2:container', 'ns2:movimentacao', 'ns2:terminal', 'ns2:equipamento',
  'ns2:observacao', 'ns2:ListMovimentacoesResponse',
  'soap:Envelope', 'soap:Header', 'soap:Body',
];
const TOKENS = NAMES.flatMap(name => [te.encode('<' + name), te.encode('</' + name)]);
const NAME_IDS = new Map(NAMES.map((name, i) => [name, i * 2]));
const isName = b => (b >= 65 && b <= 90) || (b >= 97 && b <= 122) ||
  (b >= 48 && b <= 57) || b === 95 || b === 45 || b === 46 || b === 58;
const starts = (b, i, signature) => {
  if (i + signature.length > b.length) return false;
  for (let j = 0; j < signature.length; j++) if (b[i + j] !== signature[j]) return false;
  return true;
};
const CDATA = te.encode('<![CDATA['), COMMENT = te.encode('<!--');
const PI = te.encode('<?');
function skipUntil(b, i, marker) {
  for (; i + marker.length <= b.length; i++) if (starts(b, i, marker)) return i + marker.length;
  // Even truncated/invalid XML remains byte-preserved.
  return b.length;
}
function skipTag(b, i) {
  let quote = 0;
  for (; i < b.length; i++) {
    const c = b[i];
    if (quote) { if (c === quote) quote = 0; }
    else if (c === 34 || c === 39) quote = c;
    else if (c === 62) return i + 1;
  }
  return b.length;
}
function skipDeclaration(b, i) {
  let quote = 0, brackets = 0;
  for (; i < b.length; i++) {
    const c = b[i];
    if (quote) { if (c === quote) quote = 0; }
    else if (c === 34 || c === 39) quote = c;
    else if (c === 91) brackets++;
    else if (c === 93 && brackets) brackets--;
    else if (c === 62 && !brackets) return i + 1;
  }
  return b.length;
}
function varint(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('invalid LPX2 length');
  const bytes = [];
  while (n >= 128) { bytes.push((n % 128) | 128); n = Math.floor(n / 128); }
  bytes.push(n);
  return Uint8Array.from(bytes);
}
function readVarint(b, state) {
  let n = 0, mul = 1;
  for (;;) {
    if (state.p >= b.length) throw Error('truncated LPX2 varint');
    const c = b[state.p++];
    n += (c & 127) * mul;
    if (!Number.isSafeInteger(n)) throw Error('LPX2 varint overflow');
    if (!(c & 128)) return n;
    mul *= 128;
    if (mul > Number.MAX_SAFE_INTEGER) throw Error('LPX2 varint overflow');
  }
}
function concat(parts, total) {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
export function packSoapXml2(input) {
  const b = typeof input === 'string' ? te.encode(input) : input;
  if (!(b instanceof Uint8Array)) throw TypeError('expected string or Uint8Array');
  const parts = [MAGIC];
  let size = MAGIC.length, cursor = 0, raw = 0;
  const append = p => { parts.push(p); size += p.length; };
  const literal = (start, end) => {
    if (end <= start) return;
    append(Uint8Array.of(0));
    append(varint(end - start));
    append(b.subarray(start, end));
  };
  while (cursor < b.length) {
    if (b[cursor] !== 60) { cursor++; continue; }
    if (starts(b, cursor, CDATA)) { cursor = skipUntil(b, cursor + CDATA.length, Uint8Array.of(93,93,62)); continue; }
    if (starts(b, cursor, COMMENT)) { cursor = skipUntil(b, cursor + COMMENT.length, Uint8Array.of(45,45,62)); continue; }
    if (starts(b, cursor, PI)) { cursor = skipUntil(b, cursor + 2, Uint8Array.of(63,62)); continue; }
    if (cursor + 1 < b.length && b[cursor + 1] === 33) { cursor = skipDeclaration(b, cursor + 2); continue; }
    let begin = cursor + 1, closing = false;
    if (b[begin] === 47) { closing = true; begin++; }
    let end = begin;
    while (end < b.length && isName(b[end])) end++;
    if (end !== begin) {
      const name = new TextDecoder().decode(b.subarray(begin, end));
      const token = NAME_IDS.get(name);
      if (token !== undefined) {
        literal(raw, cursor);
        append(Uint8Array.of(1, token + (closing ? 1 : 0)));
        raw = end;
      }
    }
    cursor = skipTag(b, end);
  }
  literal(raw, b.length);
  return concat(parts, size);
}
export function unpackSoapXml2(b, maxOutputBytes = 256 * 1024 * 1024) {
  if (!(b instanceof Uint8Array) || !starts(b, 0, MAGIC)) throw Error('bad LPX2 magic');
  const state = { p: MAGIC.length }, parts = [];
  let total = 0;
  while (state.p < b.length) {
    const kind = b[state.p++];
    let part;
    if (kind === 0) {
      const len = readVarint(b, state);
      if (len > b.length - state.p) throw Error('truncated LPX2 literal');
      part = b.subarray(state.p, state.p + len);
      state.p += len;
    } else if (kind === 1) {
      if (state.p >= b.length) throw Error('truncated LPX2 token');
      part = TOKENS[b[state.p++]];
      if (!part) throw Error('invalid LPX2 token');
    } else throw Error('invalid LPX2 record');
    total += part.length;
    if (total > maxOutputBytes) throw Error('LPX2 output limit exceeded');
    parts.push(part);
  }
  return concat(parts, total);
}
