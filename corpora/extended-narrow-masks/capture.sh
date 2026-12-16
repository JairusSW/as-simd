#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out="build/extended-narrow-masks/$arch"
for mode in 0 1; do
  dir="$out"
  if [ "$mode" = 1 ]; then dir="$out/swar"; fi
  for phase in 0 1; do
    AS_SIMD_MASK_SWAR_CAPTURE="$mode" AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$dir/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$arch" extended-narrow-masks
  done
done
