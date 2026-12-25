#!/bin/bash
# One artifact update step: save the version from the last publish (arg 1, optional), then build + verify
# (retry when a test finishes between build and verify) and print the READY line. Publish only after READY.
TI="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$TI/../test-run-2026-12-14"
if [ -n "$1" ]; then
  echo "{\"slug\":\"<artifact-slug>\",\"version\":\"$1\",\"url\":\"<artifact-url>\"}" > "$RUN/artifact.json"
fi
cd "$TI" || exit 1
for i in 1 2 3 4 5; do
  out=$(node tools/artifact-tick.mjs <scratch-folder>/artifact 2>&1)
  if echo "$out" | grep -q "^READY"; then echo "$out" | tail -1; echo "base_version=$(node -e 'console.log(require(process.argv[1]).version)' "$RUN/artifact.json")"; exit 0; fi
  echo "try $i: $(echo "$out" | grep -E '≠|differs|STOP|Error' | head -2 | tr '\n' ' ')"
  sleep 3
done
echo "NOT READY after 5 tries"; exit 1
