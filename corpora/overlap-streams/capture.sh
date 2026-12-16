#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
for schedule in end8pipe pairs8m; do
  out="build/overlap-streams/$arch/$schedule"
  unset AS_SIMD_FORWARD_OVERLAP
  AS_SIMD_PAIRED_PHASE=0 AS_SIMD_PAIRED_RESULTS="$out/disjoint" \
    sh corpora/overlap-streams/run.sh measure "$arch" "$schedule"
  for phase in 0 1; do
    AS_SIMD_FORWARD_OVERLAP=256 AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/overlap-$phase" \
      sh corpora/overlap-streams/run.sh measure "$arch" "$schedule"
  done
done
