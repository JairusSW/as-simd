#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-selected, measure, measure-selected, build-pipeline or measure-pipeline}
arch=${2:?arm64 or x64}
out=build/mixed-seeds/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build-pipeline ] || [ "$action" = measure-pipeline ]; then
  schedule=${3:?vector, ahead or words}
  case "$schedule" in vector|ahead|words) ;; *) exit 2 ;; esac
  out="build/mixed-seed-pipeline-$schedule/$arch"
  if [ "$action" = measure-pipeline ]; then
    export AS_SIMD_PAIRED_BASELINES="plain control hand serial"
    exec sh corpora/measure-paired-streams.sh "$out" mixed-seed-pipeline "$revision" auto
  fi
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand serial auto; do
      source=index
      pipeline=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        serial) pipeline=serial ;;
        auto) pipeline=$schedule ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SHARED_SEED_PIPELINE="$pipeline" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/mixed-seeds/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" --textFile "$dir/$profile.wat"
    done
    node corpora/mixed-seeds/check.mjs "$dir" "$schedule"
  done
  exit
fi
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand auto; do
      source=index
      fusion=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        auto) fusion=1 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SHARED_SEED_PIPELINE=0 \
        AS_SIMD_MIXED_TWO_LOADS=1 AS_SIMD_ARM_SCHEDULE=mixed \
        AS_SIMD_MIXED_WORD_MEMORY=both AS_SIMD_MIXED_WORD_INPUTS=0 AS_SIMD_MIXED_WORD_SEED="$fusion" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/mixed-seeds/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    node corpora/mixed-seeds/check.mjs "$dir"
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let state = 0x724231d9;
const fixture = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(process.argv[2], fixture);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
if [ "$action" = verify-selected ]; then
  selected="build/mixed-seeds-selected/$arch"
  seedSetting=${AS_SIMD_MIXED_WORD_SEED:-default}
  mkdir -p "$selected/runner"
  cp "$out/input.bin" "$selected/input.bin"
  cp "$out/runner/wago" "$selected/runner/wago"
  for engine in v8 jsc wago; do
    target="$selected/$engine"
    mkdir -p "$target"
    cp "$out/$engine/plain.wasm" "$out/$engine/hand.wasm" "$target"
    for profile in control auto; do
      unset AS_SIMD_MIXED_WORD_SEED
      if [ "$profile" = control ]; then
        export AS_SIMD_MIXED_WORD_SEED=0
      elif [ "$seedSetting" != default ]; then
        export AS_SIMD_MIXED_WORD_SEED="$seedSetting"
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SHARED_SEED_PIPELINE=0 WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/mixed-seeds/index.ts --config none --enable simd \
          --exportRuntime -O3 --transform ./transform -o "$target/$profile.wasm"
    done
    expected="$target/control.wasm"
    if [ "$seedSetting" != 0 ] && { [ "$arch" = arm64 ] || [ "$engine" = jsc ] || [ "$seedSetting" = 1 ]; }; then
      expected="$out/$engine/auto.wasm"
    fi
    cmp "$expected" "$target/auto.wasm"
    node corpora/check.mjs "$target/plain.wasm" "$target/control.wasm" "$target/auto.wasm"
    node corpora/stream-order/traps.mjs --large-groups "$target/plain.wasm" "$target/auto.wasm"
  done
  exit
fi
if [ "$action" = measure-selected ]; then
  export AS_SIMD_PAIRED_BASELINES=control
  exec sh corpora/measure-paired-streams.sh "build/mixed-seeds-selected/$arch" mixed-seeds "$revision" auto
fi
test "$action" = measure
exec sh corpora/measure-paired-streams.sh "$out" mixed-seeds "$revision" auto
