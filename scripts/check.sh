#!/bin/sh
# Usage: scripts/check.sh
# Syntax of every script, unit tests, lint (a few seconds). Before each commit.
set -eu
cd "$(dirname "$0")/.."
for f in extension.js models/*.js media/*.js scripts/*.js test/*.js; do
    node --check "$f"
done
run() {   # quiet on success, full output on failure
    out=$("$@" 2>&1) || { echo "$out" >&2; exit 1; }
}
run npm test
node scripts/lint.js
echo "check: ok"
