# Experimental Java SOAP/XML token benchmark

Standalone Java 21 program. No dependencies; neither the SOAP service nor the mesh production codec is modified.

## Run

```bash
javac scripts/java/LevelPackSoapBench.java
java -Xmx512m -cp scripts/java LevelPackSoapBench /secure/local/novvs-response.xml
```

**Do not commit or upload real SOAP responses**: they may contain commercially sensitive information. The input file is read locally, and the benchmark prints only aggregate sizes and timing.

## Local preliminary measurements (Java 21, not NOVVS server)

Tested against a supplied 28,253,381-byte SOAP response with 5,000 process records. Per-operation median of seven runs after three warm-ups; times are single-machine development measurements.

| Format | Bytes | Encode ms | Decode ms |
|---|---:|---:|---:|
| SOAP XML | 28,253,381 | — | — |
| GZIP | 898,083 | 116.64 | 23.91 |
| LPXJ1 | 3,112,072 | 34.30 | 14.92 |
| LPXJ1 + GZIP | 487,865 | 89.96 | 21.98 |

These results were collected from the earlier equivalent local Java prototype. Re-run with the checked-in implementation and the actual target JDK to confirm them.

## Format / limitations

LPXJ1 is an experimental, versioned fixed dictionary using nine complete lexical fragments found in one NOVVS operation. It is **not** wire-compatible with LPX1/LPX2. It substitutes exact byte sequences (including any occurrences inside CDATA/comments), but decoding restores all bytes identically; it does not semantically parse XML. Any future Java/PHP decoder must implement the same dictionary and exact escape rules.

This is a CPU serialization benchmark only, not a network/SOAP latency measurement. Next gates: verify target JDK compatibility, implement a PHP decoder, fuzz malformed/corrupted input, compare wire transfer times across actual links, set payload thresholds, test concurrency and tail latency, and negotiate codec capability before enabling any server-side response compression.
