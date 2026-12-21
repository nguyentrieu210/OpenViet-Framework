#!/bin/bash
# Flycam desktop benchmark runner (SPEC 116). Synthetic data only.
#   DATA=<set> [PY=python] [OUT=<dir>] [SRC=<tools/flycam to test>] [OMP=2] [RUNS=1] [SPY=1] \
#     bench.sh <tag> <kernel binary> [bench_flight.py run args...]
# Quick mode (27 images, balanced, alignment only, 3 runs):
#   DATA=<dir> RUNS=3 bench.sh quick <kernel> --mode balanced --phase align
# Each run waits for 1-min load < 14 and >= 4.5G free disk, records the load in <OUT>/<tag>-<n>.json,
# and is killed (cache removed) if free disk drops under 2.5G: the dev host also serves production.
# OMP stands in for the OMP_NUM_THREADS=2 that main's desktop/main.cjs passes to the worker;
# since SPEC 116 flight.py replaces it with its thread count before native libraries loads.
here=$(cd "$(dirname "$0")" && pwd)
tag=$1 kernel=$(realpath "$2"); shift 2
: "${DATA:?set DATA to a bench_flight.py make folder}"
PY=${PY:-python} OUT=${OUT:-$(dirname "$DATA")/runs} SRC=${SRC:-$here}
mkdir -p "$OUT"
avail() { df --output=avail -BM "$DATA" | tail -1 | tr -dc 0-9; }
for n in $(seq "${RUNS:-1}"); do
  while [ "$(cut -d. -f1 /proc/loadavg)" -ge 14 ]; do sleep 15; done
  [ "$(avail)" -ge 4608 ] || { echo "low disk $tag"; exit 1; }
  name=$tag-$n
  echo "start $name $(date +%T) $(cat /proc/loadavg)"
  before=$(ls -d "$(dirname "$DATA")"/flycam-bench-* 2>/dev/null)
  FLYCAM_SRC=$SRC FLYCAM_KERNEL=$kernel OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=${OMP:-2} PYTHONDONTWRITEBYTECODE=1 \
    nice -n 10 ${SPY:+py-spy record --idle --native -r 20 -f speedscope -o "$OUT/$name.speedscope.json" --} \
    "$PY" "$here/bench_flight.py" run "$DATA" --out "$OUT/$name.json" "$@" > "$OUT/$name.log" 2>&1 &
  pid=$! low=0
  while kill -0 $pid 2>/dev/null; do
    if [ "$(avail)" -lt 2560 ]; then
      pkill -P $pid; kill $pid; low=1; echo "killed: low disk"; sleep 3
      for d in $(ls -d "$(dirname "$DATA")"/flycam-bench-* 2>/dev/null); do
        echo "$before" | grep -qx "$d" || "$PY" -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$d"
      done
    fi
    sleep 2
  done
  wait $pid; rc=$?
  echo "end $name $(date +%T) rc=$rc low=$low $(cat /proc/loadavg)"
  [ $rc = 0 ] || exit $rc
done
