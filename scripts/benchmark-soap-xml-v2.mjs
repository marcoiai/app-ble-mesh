// node scripts/benchmark-soap-xml-v2.mjs 10000
// Synthetic SOAP comparison: GZIP, LPX1, LPX2, and combinations.
// LPX2 must be byte-identical even for CDATA, comments, attributes and Unicode.
import { gzipSync, gunzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { packSoapXml, unpackSoapXml } from './soap-xml-levelpack.mjs';
import { packSoapXml2, unpackSoapXml2 } from './soap-xml-levelpack-v2.mjs';
const enc = new TextEncoder();
const count = Number(process.argv[2] ?? 10000);
if (!Number.isSafeInteger(count) || count < 1 || count > 100000) throw Error('count must be 1..100000');
const rows = Array.from({length:count}, (_,i) =>
  '  <ns2:movimentacao codigo="' + (1000000+i) + '" estado="CONCLUIDO">\n' +
  '    <ns2:container>MSCU'+String(i % 1500).padStart(7,'0')+'</ns2:container>\n' +
  '    <ns2:terminal>T'+(i%3)+'</ns2:terminal>\n' +
  '    <ns2:equipamento>RTG-'+(i%7)+'</ns2:equipamento>\n' +
  '    <ns2:timestamp>'+(1790000000000 + 1500*i)+'</ns2:timestamp>\n' +
  '    <ns2:observacao>Operação &amp; controle — pátio</ns2:observacao>\n' +
  '  </ns2:movimentacao>').join('\n');
const soap = '<?xml version="1.0" encoding="UTF-8"?>\n'+
  '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns2="urn:novvs">\n'+
  '<soap:Body><ns2:ListMovimentacoesResponse>\n'+ rows +
  '\n</ns2:ListMovimentacoesResponse></soap:Body></soap:Envelope>';
const samples = [
  ['bulk', enc.encode(soap)],
  ['CDATA and comments',enc.encode('<?xml version="1.0"?><integer><!-- <integer>ignored</integer> --><![CDATA[<integer>a & b</integer>]]><integer x="<integer>">5</integer><?instruction <integer>?></integer>')],
  ['Unicode and namespaces',enc.encode('<soap:Envelope xmlns:soap="urn:x"><soap:Body><ns2:string attr="á &amp; 𐍈">ø</ns2:string></soap:Body></soap:Envelope>')],
  ['unknown and empty',enc.encode('<root><unknown a="1">x</unknown><integer/><boolean>0</boolean></root>')],
  ['declaration',enc.encode('<!DOCTYPE root [ <!ENTITY z "<integer>"> ]><root><![CDATA[<string>not a tag</string>]]><string>&z;</string></root>')],
];
const equal = (a,b) => Buffer.from(a).equals(Buffer.from(b));
function timed(fn) { const t=performance.now(); const value=fn(); return {value,ms:performance.now()-t}; }
for (const [name,input] of samples) {
  const lp = packSoapXml2(input);
  const back = unpackSoapXml2(lp);
  if (!equal(input,back)) throw Error('LPX2 round-trip failed: '+name);
}
for (const invalid of [
  Uint8Array.of(0,0,0,0),
  Uint8Array.of(0x4c,0x50,0x58,0x32,1,255),
  Uint8Array.of(0x4c,0x50,0x58,0x32,0,255),
]) {
  let rejected=false;
  try { unpackSoapXml2(invalid); } catch { rejected=true; }
  if (!rejected) throw Error('LPX2 accepted invalid record');
}
const input = samples[0][1];
const gz = timed(()=>gzipSync(input));
const lp1 = timed(()=>packSoapXml(input));
const lp2 = timed(()=>packSoapXml2(input));
const lp1gz = timed(()=>gzipSync(lp1.value));
const lp2gz = timed(()=>gzipSync(lp2.value));
const decoded = [
  ['GZIP',timed(()=>gunzipSync(gz.value))],
  ['LPX1',timed(()=>unpackSoapXml(lp1.value))],
  ['LPX2',timed(()=>unpackSoapXml2(lp2.value))],
  ['LPX1 + GZIP',timed(()=>unpackSoapXml(gunzipSync(lp1gz.value)))],
  ['LPX2 + GZIP',timed(()=>unpackSoapXml2(gunzipSync(lp2gz.value)))],
];
for(const [label,run] of decoded) if(!equal(run.value,input)) throw Error('bulk round-trip failed: '+label);
console.log('Synthetic SOAP movements:',count);
console.log('Method'.padEnd(20),'Bytes'.padStart(12),'% SOAP'.padStart(10),'Encode ms'.padStart(12));
for(const [label,bytes,ms] of [
  ['SOAP XML',input.length,0],
  ['SOAP + GZIP',gz.value.length,gz.ms],
  ['SOAP + LPX1',lp1.value.length,lp1.ms],
  ['SOAP + LPX1 + GZIP',lp1gz.value.length,lp1.ms+lp1gz.ms],
  ['SOAP + LPX2',lp2.value.length,lp2.ms],
  ['SOAP + LPX2 + GZIP',lp2gz.value.length,lp2.ms+lp2gz.ms],
]) console.log(label.padEnd(20),String(bytes).padStart(12),(100*bytes/input.length).toFixed(2).padStart(10),ms.toFixed(2).padStart(12));
console.log('Decode ms:',Object.fromEntries(decoded.map(([label,v])=>[label,+v.ms.toFixed(2)])));
console.log('Byte-identical round-trip: PASS across',samples.length,'cases; invalid input: rejected');
console.log('NOTE: single-run synthetic benchmark, not production NOVVS throughput.');
