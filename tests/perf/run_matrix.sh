#!/usr/bin/env bash
# Phase 3.3 量測矩陣 (結果寫到 ${OUT:-/tmp/v6k-perf})；需先建立 /tmp/v6k-site-B、/tmp/v6k-site-C (tests/perf/make_site.sh)
set -u
OUT="${OUT:-/tmp/v6k-perf}"; mkdir -p "$OUT"
cd "$(dirname "$0")/../.."
run() { local name="$1"; shift; echo "== $name"; timeout 1500 node tests/perf/perf.mjs "$@" --out "$OUT/$name.json" > "$OUT/$name.log" 2>&1; echo "   exit $?"; }
run A-desktop-none   --scenario A --profile desktop --runs 5 --long 20
run A-mobile-none    --scenario A --profile mobile  --runs 3 --long 10
run A-3g-boot        --scenario A --profile mobile-3g --runs 3 --only boot
run B-desktop-none   --scenario B --profile desktop --runs 5 --long 20
run B-desktop-500    --scenario B --profile desktop --runs 3 --records 500  --only ui,quiz,backup
run B-desktop-3000   --scenario B --profile desktop --runs 3 --records 3000 --only ui,quiz,backup
run B-desktop-all    --scenario B --profile desktop --runs 3 --records all  --only ui,quiz,backup
run B-desktop-heavy  --scenario B --profile desktop --runs 5 --records heavy --long 20
run B-mobile-none    --scenario B --profile mobile  --runs 3 --long 10
run B-mobile-heavy   --scenario B --profile mobile  --runs 3 --records heavy --long 10
run B-3g-boot        --scenario B --profile mobile-3g --runs 3 --only boot
if [ -f /tmp/v6k-site-C/sw.js ]; then
run C-desktop-heavy  --scenario C --profile desktop --runs 3 --records heavy --long 10
run C-mobile-heavy   --scenario C --profile mobile  --runs 3 --records heavy --only ui,quiz,backup
fi
echo MATRIXDONE
