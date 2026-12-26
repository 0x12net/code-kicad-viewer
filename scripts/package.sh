#!/bin/sh
# Usage: scripts/package.sh [X.Y.Z]
# Builds dist/code-kicad-viewer-<version>.vsix. The version of a release comes
# from its git tag (.github/workflows/release.yml); without one it is the
# development version of package.json.
set -eu
cd "$(dirname "$0")/.."
version=${1:-$(node -p 'require("./package.json").version')}
if [ $# -gt 0 ] && ! echo "$version" | grep -Eqx '(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)'; then
    echo "package: version must be X.Y.Z, got '$version'" >&2
    exit 1
fi
rm -rf dist
mkdir dist
npx --yes @vscode/vsce@4.1.1 package "$version" --no-dependencies \
    --no-git-tag-version --no-update-package-json \
    --out "dist/code-kicad-viewer-$version.vsix"
