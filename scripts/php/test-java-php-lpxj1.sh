#!/usr/bin/env bash
set -euo pipefail

# Run from anywhere: bash scripts/php/test-java-php-lpxj1.sh [/path/to/local-response.xml]
# Uses a synthetic fixture by default. Never commits or uploads input data.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if [ "$#" -gt 0 ]; then
  original="$1"
else
  original="$tmp/sample.xml"
  printf '%s' '<?xml version="1.0"?><root><ns2:DefaultListProcessosResult><item xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema" xsi:type="xs:int">42</item><item xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true"/><![CDATA[<item>literal</item>]]><!-- comment --></ns2:DefaultListProcessosResult></root>' > "$original"
fi
javac -d "$tmp" "$root/scripts/java/LevelPackSoapBench.java" "$root/scripts/java/LevelPackSoapEmit.java"
java -cp "$tmp" LevelPackSoapEmit "$original" "$tmp/encoded.lpxj1"
php "$root/scripts/php/verify-php-lpxj1.php" "$original" "$tmp/encoded.lpxj1"
