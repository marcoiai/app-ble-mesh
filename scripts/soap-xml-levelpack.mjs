/**
 * Experimental reversible SOAP/XML transport codec, LPX1.
 * Substitutes repeated XML tag/attribute fragments with compact dictionary IDs.
 * Raw bytes outside matches are copied unchanged: whitespace, prefixes, UTF-8,
 * declaration, attribute order and payload text survive byte for byte.
 * This is not an XML parser and does not mutate the SOAP contract.
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAGIC = [0x4c, 0x50, 0x58, 0x31]; // LPX1

function writeVarint(out, input) {
  if (!Number.isSafeInteger(input) || input < 0) throw new Error('invalid length');
  let n = input;
  while (n >= 128) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  out.push(n);
}

function readVarint(bytes, cursor) {
  let result = 0, multiplier = 1;
  while (true) {
    if (cursor.offset >= bytes.length) throw new Error('truncated varint');
    const byte = bytes[cursor.offset++];
    result += (byte & 0x7f) * multiplier;
    if (!Number.isSafeInteger(result)) throw new Error('varint overflow');
    if (!(byte & 0x80)) return result;
    multiplier *= 128;
    if (multiplier > Number.MAX_SAFE_INTEGER) throw new Error('varint overflow');
  }
}

function checkedSlice(bytes, cursor, length) {
  if (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - cursor.offset) {
    throw new Error('truncated segment');
  }
  const value = bytes.subarray(cursor.offset, cursor.offset + length);
  cursor.offset += length;
  return value;
}

/** Candidate fragments: entire repeated opening/closing tag prefixes and attribute keys. */
function collectCandidates(input) {
  // Decoding is used ONLY to discover ASCII fragments; actual encoding operates
  // on the source bytes, preserving even unusual original byte sequences.
  const text = decoder.decode(input);
  const counts = new Map();
  const add = (s) => { if (s.length >= 4 && s.length <= 120) counts.set(s, (counts.get(s) ?? 0) + 1); };
  for (const m of text.matchAll(/<\/?[A-Za-z_][\w.:-]*/g)) add(m[0]);
  for (const m of text.matchAll(/\s+[A-Za-z_][\w.:-]*\s*=\s*["']/g)) add(m[0]);
  // Namespace declaration often appears in SOAP headers. Do not touch values.
  for (const m of text.matchAll(/xmlns(?::[A-Za-z_][\w.-]*)?\s*=\s*["']/g)) add(m[0]);
  return [...counts].filter(([s, n]) => n >= 3 && n * (s.length - 2) > s.length + 3)
    .sort((a, b) => b[1] * b[0].length - a[1] * a[0].length)
    .slice(0, 255)
    .map(([s]) => encoder.encode(s));
}

function flatten(chunks, length) {
  const out = new Uint8Array(length); let pos = 0;
  for (const chunk of chunks) { out.set(chunk, pos); pos += chunk.length; }
  return out;
}

export function packSoapXml(input) {
  const source = typeof input === 'string' ? encoder.encode(input) : input;
  if (!(source instanceof Uint8Array)) throw new TypeError('expected string or Uint8Array');
  const dict = collectCandidates(source);
  const buckets = new Map();
  dict.forEach((pattern, id) => {
    const bucket = buckets.get(pattern[0]) ?? [];
    bucket.push({ pattern, id });
    buckets.set(pattern[0], bucket);
  });
  for (const bucket of buckets.values()) bucket.sort((a, b) => b.pattern.length - a.pattern.length);

  const out = [...MAGIC];
  writeVarint(out, dict.length);
  for (const term of dict) { writeVarint(out, term.length); for (const b of term) out.push(b); }
  let pos = 0, literalStart = 0;
  while (pos < source.length) {
    let match;
    for (const candidate of buckets.get(source[pos]) ?? []) {
      const term = candidate.pattern;
      if (pos + term.length > source.length) continue;
      let equal = true;
      for (let j = 1; j < term.length; j++) if (source[pos + j] !== term[j]) { equal = false; break; }
      if (equal) { match = candidate; break; }
    }
    if (!match) { pos++; continue; }
    if (pos > literalStart) {
      out.push(0);
      writeVarint(out, pos - literalStart);
      for (let j = literalStart; j < pos; j++) out.push(source[j]);
    }
    out.push(1);
    writeVarint(out, match.id);
    pos += match.pattern.length;
    literalStart = pos;
  }
  if (literalStart < source.length) {
    out.push(0);
    writeVarint(out, source.length - literalStart);
    for (let j = literalStart; j < source.length; j++) out.push(source[j]);
  }
  return Uint8Array.from(out);
}

export function unpackSoapXml(packed, maxOutputBytes = 256 * 1024 * 1024) {
  if (!(packed instanceof Uint8Array)) throw new TypeError('expected Uint8Array');
  const cursor = { offset: 0 };
  for (const magic of MAGIC) if (packed[cursor.offset++] !== magic) throw new Error('invalid LPX1 magic');
  const count = readVarint(packed, cursor);
  if (count > 255) throw new Error('dictionary too large');
  const dict = [];
  for (let i = 0; i < count; i++) dict.push(checkedSlice(packed, cursor, readVarint(packed, cursor)));
  const chunks = []; let total = 0;
  while (cursor.offset < packed.length) {
    const kind = packed[cursor.offset++];
    let chunk;
    if (kind === 0) chunk = checkedSlice(packed, cursor, readVarint(packed, cursor));
    else if (kind === 1) {
      const id = readVarint(packed, cursor);
      if (id >= dict.length) throw new Error('invalid LPX1 token');
      chunk = dict[id];
    } else throw new Error('invalid LPX1 record');
    total += chunk.length;
    if (total > maxOutputBytes) throw new Error('LPX1 output limit exceeded');
    chunks.push(chunk);
  }
  return flatten(chunks, total);
}
