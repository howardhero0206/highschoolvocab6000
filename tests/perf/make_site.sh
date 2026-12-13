#!/usr/bin/env bash
# 建立效能量測用的網站複本：/tmp/v6k-site-<名稱>，data/ 換成模擬資料並重新產生 sw.js 離線清單 (不會修改 repo)
# 用法：bash tests/perf/make_site.sh B /tmp/v6k-scale-full/data
set -euo pipefail
NAME="$1"; DATA="$2"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="/tmp/v6k-site-$NAME"
case "$OUT" in "$REPO"*) echo "拒絕：輸出不可在 repo 內" >&2; exit 1;; esac
rm -rf "$OUT"; mkdir -p "$OUT"
tar -C "$REPO" --exclude=.git --exclude=content --exclude=data --exclude=tests --exclude=node_modules -cf - . | tar -C "$OUT" -xf -
cp -r "$DATA" "$OUT/data"
cp "$REPO/data/changelog.json" "$OUT/data/changelog.json"
node "$OUT/tools/build_offline.mjs" | tail -1
