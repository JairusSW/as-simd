#!/bin/sh
set -eu
arch=${1:?target architecture}
payload=${2:?payload path}
results=${3:?raw results directory}
destination=${4:?new capture directory}
modules=${AS_SIMD_COHORT_DIR:-build/current-cohort/$arch}
native_engines=${AS_SIMD_COHORT_NATIVE_ENGINES-"v8 jsc wago"}
swar_engines=${AS_SIMD_COHORT_SWAR_ENGINES-"v8 jsc wago"}

case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
test ! -e "$destination"
test ! -L "$destination"
test -n "$native_engines$swar_engines"
parent=$(dirname "$destination")
mkdir -p "$parent"
stage=$(mktemp -d "$parent/.cohort-archive.XXXXXXXX")
trap 'rm -r "$stage"' EXIT

AS_SIMD_COHORT_DIR="$modules" sh corpora/cohort/report-deployment.sh "$arch" "$payload" "$results"
cp "$modules/manifest.json" "$stage/manifest.json"
for phase in 0 1; do
  for engine in $native_engines; do
    cat "$results/phase-$phase/$engine-summary.jsonl"
  done
done > "$stage/summary.jsonl"
for engine in $swar_engines; do
  cat "$results/swar/$engine-summary.jsonl"
done >> "$stage/summary.jsonl"

set --
if [ -n "$native_engines" ]; then set -- "$@" phase-0 phase-1; fi
if [ -n "$swar_engines" ]; then set -- "$@" swar; fi
for snapshot in host-start.json jsc-start.json host-end.json; do
  if [ -f "$results/$snapshot" ]; then set -- "$@" "$snapshot"; fi
done
COPYFILE_DISABLE=1 tar -czf "$stage/samples.tar.gz" -C "$results" "$@"

modules=$(cd "$modules" && pwd)
mkdir "$stage/replay"
ln -s "$modules" "$stage/replay/$arch"
revision=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).commit' "$stage/manifest.json")
node corpora/cohort/verify-current.mjs --capture="$stage" --against="$stage/replay" --revision="$revision" "$payload"
rm "$stage/replay/$arch"
rmdir "$stage/replay"

test ! -e "$destination"
test ! -L "$destination"
node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$stage" "$destination"
trap - EXIT
