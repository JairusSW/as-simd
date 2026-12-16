#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
out=build/word-cursor-layout/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ]; then
  node corpora/cohort/build-word-cursors.mjs "$arch"
  git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$out/input.bin"
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
test "$action" = measure
AS_SIMD_COHORT_ROUND_BYTES=4194304 exec sh corpora/measure-paired-streams.sh "$out" word-cursor-layout "$revision" forward end relative
