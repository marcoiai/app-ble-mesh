// Run: node scripts/benchmark-soap-xml.mjs 1000
// Uses synthetic SOAP envelopes, never actual port/client data.
import { gzipSync, gunzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { packSoapXml, unpackSoapXml } from './soap-xml-levelpack.mjs';
const enc = new TextEncoder();
const count = Number(process.argv[2] ?? 1000);
if (!Number.isSafeInteger(count) || count < 1 || count > 100000) throw new Error('count must be 1..100000');
const escapeXml = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const rows = Array.from({length: count}, (_, i) =>
  '      <ns2:movimentacao codigo="' + (1000000+i) + '" estado="CONCLUIDO">\n' +
  '        <ns2:container>' + escapeXml('MSCU' + String(i % 1500).padStart(7, '0')) + '</ns2:container>\n' +
  '        <ns2:terminal>T' + (i%3) + '</ns2:terminal>\n' +
  '        <ns2:equipamento>RTG-' + (i%7) + '</ns2:equipamento>\n' +
  '        <ns2:timestamp>' + (1790000000000 + 1500 * i) + '</ns2:timestamp>\n' +
  '        <ns2:observacao>Operação &amp; controle — pátio ' + (i%3) + '</ns2:observacao>\n' +
  '      </ns2:movimentacao>').join('\n');
const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns2="http://novvs.enova.com.br/">\n' +
  '  <soap:Body>\n    <ns2:ListMovimentacoesResponse>\n' + rows +
  '\n    </ns2:ListMovimentacoesResponse>\n  </soap:Body>\n</soap:Envelope>';
const original = enc.encode(xml);
function measure(fn) { const start=performance.now(); const value=fn(); return {value, ms: performance.now()-start}; }
function eq(a,b) { return Buffer.from(a).equals(Buffer.from(b)); }
const gzip = measure(()=> gzipSync(original));
const lpx = measure(()=> packSoapXml(original));
const lpxGzip = measure(()=> gzipSync(lpx.value));
const gunzip = measure(()=> gunzipSync(gzip.value));
const lpxUnpack = measure(()=> unpackSoapXml(lpx.value));
const combo = measure(()=> unpackSoapXml(gunzipSync(lpxGzip.value)));
if (![gunzip.value,lpxUnpack.value,combo.value].every(x=>eq(original,x))) throw new Error('XML round-trip mismatch');
const malformed = lpx.value.slice(); malformed[0] ^= 0xff;
let rejected = false; try {unpackSoapXml(malformed);} catch {rejected=true;}
if (!rejected) throw new Error('malformed magic accepted');
console.log('Synthetic SOAP movements:',count);
console.log('method'.padEnd(21),'bytes'.padStart(12),'% XML'.padStart(10),'encode ms'.padStart(12));
for (const [label, size, elapsed] of [
  ['SOAP XML',original.length,0],
  ['SOAP + GZIP',gzip.value.length,gzip.ms],
  ['SOAP + LPX1',lpx.value.length,lpx.ms],
  ['SOAP + LPX1 + GZIP',lpxGzip.value.length,lpx.ms+lpxGzip.ms]
]) console.log(label.padEnd(21),String(size).padStart(12),(100*size/original.length).toFixed(2).padStart(10),elapsed.toFixed(2).padStart(12));
console.log('decode ms:', {gzip:gunzip.ms.toFixed(2),lpx:lpxUnpack.ms.toFixed(2),lpxGzip:combo.ms.toFixed(2)});
console.log('byte-identical roundtrip: PASS; corrupt header: rejected');
console.log('WARNING: single-run synthetic benchmark; includes XML body fields not present in real NOVVS WSDL.');
