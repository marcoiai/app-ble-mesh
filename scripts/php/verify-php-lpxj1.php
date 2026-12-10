<?php
declare(strict_types=1);
require_once __DIR__ . '/LevelPackSoapDecoder.php';
if ($argc !== 3) {
    fwrite(STDERR, "usage: php verify-php-lpxj1.php source.xml encoded.lpxj1\n");
    exit(2);
}
$original = file_get_contents($argv[1]);
$packed = file_get_contents($argv[2]);
if ($original === false || $packed === false) throw new RuntimeException('Unable to read input');
$start = hrtime(true);
$restored = LevelPackSoapDecoder::decode($packed, strlen($original));
$elapsed = (hrtime(true) - $start) / 1e6;
if (!hash_equals(hash('sha256', $original), hash('sha256', $restored))) {
    throw new RuntimeException('Java -> PHP byte-exact roundtrip mismatch');
}
foreach (["LPXJ\x02", "LPXJ\x01\xFF", "LPXJ\x01\xFF\xFE"] as $bad) {
    try { LevelPackSoapDecoder::decode($bad); throw new RuntimeException('Invalid packet accepted'); }
    catch (UnexpectedValueException $expected) {}
}
// The synthetic fixture is smaller than 1024 B. Set the cap below the
// *actual* decoded length, otherwise the limit is not supposed to trigger.
$tooSmallLimit = strlen($original) - 1;
if ($tooSmallLimit < 0) throw new RuntimeException('Empty fixture cannot test size limit');
try {
    LevelPackSoapDecoder::decode($packed, $tooSmallLimit);
    throw new RuntimeException('Output size limit not enforced');
} catch (LengthException $expected) {}
// The exact source length must still be accepted (no off-by-one).
if (LevelPackSoapDecoder::decode($packed, strlen($original)) !== $original) {
    throw new RuntimeException('Exact output limit rejected or corrupted valid payload');
}
printf("Java -> PHP roundtrip: PASS | source: %d bytes | packed: %d bytes | PHP decode: %.2f ms | SHA-256 matched\n", strlen($original), strlen($packed), $elapsed);
