#!/bin/sh
# After every edit: syntax and lint of the file, milliseconds.
# Exit code 2 sends the problems back to the agent.
set -u
file=$(jq -r '.tool_input.file_path // empty')
case "$file" in
    "$CLAUDE_PROJECT_DIR"/*) ;;
    *) exit 0 ;;
esac
[ -f "$file" ] || exit 0
case "$file" in
    *.js) node --check "$file" || exit 2 ;;
esac
cd "$CLAUDE_PROJECT_DIR" && node scripts/lint.js "$file" || exit 2
