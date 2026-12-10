# LPXJ1 Java → PHP interoperability

Experimental transport codec. No changes to the NOVVS server, WSDL, or production mesh.

Run the synthetic test:

```bash
bash scripts/php/test-java-php-lpxj1.sh
```

Run with a locally held SOAP XML response (never commit the input or test output):

```bash
bash scripts/php/test-java-php-lpxj1.sh /secure/path/response.xml
```

The script compiles the existing Java implementation and emits LPXJ1 bytes into a temporary directory. The PHP decoder reconstructs the original message, verifies its SHA-256, rejects malformed packets and tests the configured output limit.

Local interoperability run (PHP 8.4.24, Java 21): 28,253,381 original bytes → 3,112,072 LPXJ1 bytes, exact round-trip PASS, PHP decode ~65.34 ms (one run, not a median). **This is not a full HTTP latency or production JVM benchmark.**

Protocol: magic bytes `LPXJ\x01`, followed by literals or `FF xx` tokens. `FF FF` represents a literal byte 255, other codes refer to the static dictionary in `LevelPackSoapBench.java`. The decoder caps output to 64 MiB by default; tune for approved response sizes. This dictionary is specialized for the `DefaultListProcessos` response and has an explicit version. Java and PHP deployments must ship compatible dictionaries together.

Do **not** advertise or enable LPXJ1 at the SOAP HTTP boundary yet. Before integration, implement content-encoding negotiation with uncompressed fallback, appropriate response size caps, streaming/body buffer handling, safe decompression, concurrency tests, and SOAP fault behavior. Test clients that do not support the codec; they must continue to receive ordinary SOAP/XML.
