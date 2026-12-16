#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, check or measure}
out=${AS_SIMD_WIDE_STREAM_DIR:-build/wide-stream}
arch=${AS_SIMD_WIDE_STREAM_TARGET:-x64}
case "$arch" in
  x64) goarch=amd64; goos=linux; vectors="width32 width64" ;;
  arm64) goarch=arm64; goos=""; vectors="" ;;
  *) exit 2 ;;
esac
wago_revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
wide_revision=67b9950ad53f7e99fb807e5a64f485171ca73ece
if [ "$action" = build ]; then
  mkdir -p "$out/modules" "$out/runner" "$out/wago-source" "$out/wide-source"
  for profile in plain hand control $vectors span span-memory span-memory256; do
    source=corpora/applications/buffers.ts
    set -- --transform ./transform
    plugins=""
    wide=""
    span=""
    case "$profile" in
      plain) set -- ;;
      hand) source=corpora/handwritten/buffers.ts; set -- ;;
      control) wide=32 ;;
      width*) plugins=wide; wide=${profile#width} ;;
      span) plugins=span-stream ;;
      span-*) plugins=span-stream; span=${profile#span-} ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago AS_SIMD_WIDE_STREAM="$wide" AS_SIMD_WAGO_SPAN_SCHEDULE="$span" WAGO_PLUGINS="$plugins" \
      node_modules/.bin/asc "$source" --config none --enable simd -O3 --exportRuntime "$@" -o "$out/modules/$profile.wasm"
  done
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_WAGO_SPAN_SCHEDULE
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago WAGO_PLUGINS=span-stream \
        node_modules/.bin/asc corpora/applications/buffers.ts --config none --enable simd -O3 \
        --exportRuntime --transform ./transform -o "$out/modules/span-auto.wasm"
    )
  fi
  node corpora/wide-stream/check.mjs "$out/modules" "$arch"
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let v = 0x63d5782a;
const fixture = Uint8Array.from({ length: 65536 }, () => {
  v ^= v << 13; v ^= v >>> 17; v ^= v << 5;
  return v;
});
writeFileSync(process.argv[2], fixture);
NODE
  checkout=${WAGO_DIR:-../../Wago/wago}
  git -C "$checkout" archive "$wago_revision" | tar -xf - -C "$out/wago-source"
  if [ ! -d "$out/wide/.git" ]; then
    git clone --quiet https://github.com/JairusSW/wide.git "$out/wide"
  fi
  git -C "$out/wide" cat-file -e "$wide_revision^{commit}"
  git -C "$out/wide" archive "$wide_revision" | tar -xf - -C "$out/wide-source"
  cp corpora/stream-order/wago.go "$out/runner/main.go"
  cp corpora/wide-stream/plugin.go corpora/wide-stream/span.go "$out/runner/"
  if [ ! -f "$out/runner/go.mod" ]; then go -C "$out/runner" mod init wide-stream-wago; fi
  go -C "$out/runner" mod edit \
    -require github.com/wago-org/wago@v0.0.0 -replace github.com/wago-org/wago=../wago-source \
    -require github.com/JairusSW/wide@v0.0.0 -replace github.com/JairusSW/wide=../wide-source
  GOARCH="$goarch" GOOS="${goos:-$(go env GOHOSTOS)}" CGO_ENABLED=0 \
    go -C "$out/runner" build -mod=mod -o "../runner-$goarch" .
  exit
fi

runner=${AS_SIMD_WIDE_STREAM_RUNNER:-$out/runner-$goarch}
case "$action" in check|measure) ;; *) echo "expected build, check or measure" >&2; exit 2 ;; esac
if [ "$arch" = arm64 ]; then export AS_SIMD_WAGO_REQUIRE_NATIVE_SPAN=1; fi
"$runner" "$out/modules" "$out/input.bin" check "$wago_revision" native-wide-stream
if [ "$action" = check ]; then exit; fi
mkdir -p "$out/results"
for phase in 0 1; do
  for bytes in 65536 1048576; do
    for order in forward reverse; do
      AS_SIMD_BUFFER_PHASE="$phase" AS_SIMD_STREAM_SWEEP_BYTES="$bytes" \
        "$runner" "$out/modules" "$out/input.bin" "$order" "$wago_revision" native-wide-stream \
        > "$out/results/wago-$phase-$bytes-$order.jsonl"
    done
  done
done
