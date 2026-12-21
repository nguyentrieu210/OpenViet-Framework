#!/bin/bash
# Build from a clean, disposable checkout. Publish the resulting directory at /assets/websfm-192/.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$(realpath -m "${1:?output directory}")
test ! -e "$out"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
git init -q
git fetch --depth=1 https://github.com/fdahle/websfm.git eaa6790b11825b3acd42c0f2a3e701af6da30b33
git checkout -q --detach FETCH_HEAD
npm ci --ignore-scripts --no-audit --no-fund
cp "$here"/{build.mjs,engine.js,resources.mjs,detection.mjs} .
node build.mjs "$out"
