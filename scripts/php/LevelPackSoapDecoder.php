<?php
declare(strict_types=1);

/** LPXJ1 wire decoder, compatible with scripts/java/LevelPackSoapBench.java.
 * Intended for bytes handed to the SOAP layer after HTTP transport.
 * No semantic XML parsing or changes to the WSDL.
 */
final class LevelPackSoapDecoder
{
    private const MAGIC = "LPXJ\x01";
    private const ESCAPE = "\xFF";

    private static function dictionary(): array
    {
        $xsi = ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';
        $xs = ' xmlns:xs="http://www.w3.org/2001/XMLSchema"';
        $prefix = '<item' . $xsi . $xs . ' xsi:type="xs:';
        return [
            $prefix . 'string">',
            $prefix . 'long">',
            $prefix . 'int">',
            $prefix . 'decimal">',
            $prefix . 'boolean">',
            '<item' . $xsi . ' xsi:nil="true"/>',
            '</item>',
            '<ns2:DefaultListProcessosResult>',
            '</ns2:DefaultListProcessosResult>',
        ];
    }

    public static function decode(string $packed, int $maxOutputBytes = 67108864): string
    {
        if ($maxOutputBytes < 0) {
            throw new InvalidArgumentException('Invalid maximum output length');
        }
        if (strlen($packed) < 5 || substr($packed, 0, 5) !== self::MAGIC) {
            throw new UnexpectedValueException('Invalid LPXJ1 header/version');
        }
        $dict = self::dictionary();
        $n = strlen($packed);
        $offset = 5;
        $decoded = '';
        $written = 0;
        while ($offset < $n) {
            $next = strpos($packed, self::ESCAPE, $offset);
            if ($next === false) {
                $next = $n;
            }
            $literalLength = $next - $offset;
            if ($literalLength > $maxOutputBytes - $written) {
                throw new LengthException('LPXJ1 output limit exceeded');
            }
            if ($literalLength !== 0) {
                $decoded .= substr($packed, $offset, $literalLength);
                $written += $literalLength;
            }
            if ($next === $n) {
                break;
            }
            if ($next + 1 >= $n) {
                throw new UnexpectedValueException('Truncated LPXJ1 token');
            }
            $tokenId = ord($packed[$next + 1]);
            if ($tokenId === 255) {
                $replacement = self::ESCAPE;
            } elseif (isset($dict[$tokenId])) {
                $replacement = $dict[$tokenId];
            } else {
                throw new UnexpectedValueException('Unknown LPXJ1 token ' . $tokenId);
            }
            $length = strlen($replacement);
            if ($length > $maxOutputBytes - $written) {
                throw new LengthException('LPXJ1 output limit exceeded');
            }
            $decoded .= $replacement;
            $written += $length;
            $offset = $next + 2;
        }
        return $decoded;
    }
}
