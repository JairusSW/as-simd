#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
runner=${1:?Wago stream runner}
suite=float-formats
modules="$out/bench"
results="$out/results"
base=plain
candidate=simd
input="$out/input.bin"
round_bytes=33554432
runtimes="node bun"
fp4_pair_input=0
profile_engines=0
signal=0
signal_native=0
signal_memory=0
signal_stream=0
signal_rounding=0
if [ "${2:-}" = swar ]; then
  suite=float-formats-swar
  modules="$out/decode"
  results="$out/swar-results"
  base=prior
  candidate=swar
fi
case "${2:-}" in
  decode-schedules)
    suite=float-formats-decode-schedules
    modules="$out/decode-schedules/$(node -p 'process.arch')"
    results="$out/decode-schedules-results"
    input="$out/decode-schedules-input.bin"
    profile_engines=1
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  signal-native)
    suite=float-formats-signal-native
    modules="$out/signal-native/$(node -p 'process.arch')"
    results="$out/signal-native-results"
    input="$modules/v8/input.bin"
    profile_engines=1
    signal_native=1
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  signal)
    suite=float-formats-signal
    modules="$out/signal/$(node -p 'process.arch')"
    results="$out/signal-results"
    candidate=auto
    input="$modules/v8/input.bin"
    profile_engines=1
    signal=1
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  signal-memory)
    suite=float-formats-signal-memory
    modules="$out/signal-memory/$(node -p 'process.arch')"
    results="$out/signal-memory-results"
    input="$modules/v8/input.bin"
    profile_engines=1
    signal_memory=1
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  signal-stream)
    suite=float-formats-signal-stream
    modules="$out/signal-stream/$(node -p 'process.arch')"
    results="$out/signal-stream-results"
    input="$modules/v8/input.bin"
    profile_engines=1
    signal_stream=1
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  signal-rounding)
    suite=float-formats-signal-rounding
    modules="$out/signal-rounding/$(node -p 'process.arch')"
    results="$out/signal-rounding-results"
    input="$modules/v8/input.bin"
    profile_engines=1
    signal_rounding=1
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  fp8-convert|fp8-convert-simd|fp8-convert-swar)
    suite=float-formats-fp8-convert
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/fp8-convert-input.bin"
    round_bytes=4194304
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  fp16-simd|fp16-swar|fp16-encode-simd|fp16-encode-swar|fp16-encode-branch-swar)
    fixture=${2%-*}
    fixture=${fixture%-branch}
    suite="float-formats-$fixture"
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/$fixture-input.bin"
    round_bytes=4194304
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  dot-lookup|mx-lookup)
    suite="float-formats-$2"
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/${2%-lookup}-input.bin"
    round_bytes=4194304
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  compact-dots|prepared-compact|prepared-grouped)
    suite="float-formats-$2"
    if [ "$2" = prepared-grouped ]; then suite=float-formats-prepared-compact; fi
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/compact-dots-input.bin"
    round_bytes=4194304
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  fp4-dot|fp4-dot-simd|fp4-dot-relaxed|fp4-dot-auto|fp4-dot-split|fp4-pairs-*|fp4-batch-*)
    suite=float-formats-fp4-dot
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/fp4-dot-input.bin"
    round_bytes=4194304
    case "$2" in fp4-dot-relaxed|fp4-dot-auto|fp4-dot-split) runtimes=node ;; esac
    case "$2" in fp4-pairs-*|fp4-batch-*) fp4_pair_input=1 ;; esac
    case "$2" in fp4-pairs-auto|fp4-pairs-mx-scale-*|fp4-batch-auto) profile_engines=1 ;; esac
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  mx-decode-simd|mx-decode-swar|mx-encode-simd|mx-encode-swar|mx-encode-batch|mx-encode-reduce|mx-encode-compact-swar|mx-encode-finite-swar|mx-encode-finite-simd)
    fixture=${2%-*}
    case "$2" in mx-encode-*-swar|mx-encode-finite-simd) fixture=mx-encode ;; esac
    suite="float-formats-$fixture"
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/$fixture-input.bin"
    round_bytes=4194304
    export AS_SIMD_BUFFER_PHASE=0
    ;;
  mx)
    suite=float-formats-mx
    modules="$out/mx"
    results="$out/mx-results"
    input="$out/mx-input.bin"
    round_bytes=4194304
    ;;
  dot|dot-swar)
    suite=float-formats-dot
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/dot-input.bin"
    ;;
  convert|convert-swar|convert-packed|convert-fp6*|convert-compact-swar|lookup|pair-lookup*)
    suite=float-formats-convert
    if [ "$2" = lookup ]; then
      suite=float-formats-lookup
      export AS_SIMD_BUFFER_PHASE=0
    fi
    modules="$out/$2"
    results="$out/$2-results"
    base=prior
    candidate=packed
    input="$out/convert-input.bin"
    case "$2" in
      pair-lookup*)
        suite="float-formats-$2"
        profile_engines=1
        export AS_SIMD_BUFFER_PHASE=0
        modules="$out/pair-lookup/$(node -p 'process.arch')"
        input="$out/pair-lookup-input.bin"
        ;;
    esac
    case "$2" in
      pair-lookup-default) candidate=default ;;
      pair-lookup-signed*) base=fp4; candidate=${2#pair-lookup-} ;;
    esac
    round_bytes=4194304
    ;;
esac
mkdir -p "$results"
node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$results/host.json"
for size in 65536 1048576; do
  if [ "$fp4_pair_input" = 1 ]; then input="$out/fp4-pairs-input-$size.bin"; fi
  for order in forward reverse; do
    comparisons="$base:$candidate"
    if [ "$signal" = 1 ]; then comparisons="plain:auto direct:auto packed:auto"; fi
    if [ "$signal_native" = 1 ]; then
      comparisons="plain:hand plain:default plain:loads4 plain:floatStages2 plain:floatStages4 plain:floatStages8 hand:floatStages2 hand:floatStages4 hand:floatStages8"
    fi
    if [ "$signal_memory" = 1 ]; then
      comparisons="plain:direct-memory auto:direct-store auto:direct-memory direct-store:direct-memory"
    fi
    if [ "$signal_stream" = 1 ]; then
      comparisons="plain:auto auto:direct2 auto:direct4 auto:direct8 auto:words4 auto:default plain:default"
    fi
    if [ "$signal_rounding" = 1 ]; then
      comparisons="plain:default prior:default default:edges2 default:edges4 default:edges8 plain:edges4 hand:edges4"
    fi
    if [ "$suite" = float-formats-decode-schedules ]; then comparisons="control:upper control:narrow control:combined"; fi
    for runtime in $runtimes; do
      runtime_modules="$modules"
      if [ "$profile_engines" = 1 ]; then
        case "$runtime" in node) runtime_modules="$modules/v8" ;; bun) runtime_modules="$modules/jsc" ;; esac
      fi
      for comparison in $comparisons; do
        control=${comparison%:*}
        compare=${comparison#*:}
        if [ "$order" = forward ]; then set -- "$control" "$compare"; else set -- "$compare" "$control"; fi
        prefix=""
        if [ "$signal" = 1 ]; then prefix="$control-"; fi
        if [ "$signal_native" = 1 ] || [ "$signal_memory" = 1 ] || [ "$signal_stream" = 1 ] || [ "$signal_rounding" = 1 ] ||
          [ "$suite" = float-formats-decode-schedules ]; then
          prefix="$control-$compare-"
        fi
        "$runtime" corpora/applications/run.mjs "$runtime_modules/$1.wasm" "$runtime_modules/$2.wasm" "$input" "$size" "$round_bytes" \
          > "$results/$prefix$runtime-$order-$size.jsonl"
      done
    done
    runtime_modules="$modules"
    if [ "$profile_engines" = 1 ]; then runtime_modules="$modules/wago"; fi
    if [ "$signal" = 1 ] || [ "$signal_native" = 1 ] || [ "$signal_memory" = 1 ] || [ "$signal_stream" = 1 ] || [ "$signal_rounding" = 1 ]; then
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
        > "$results/wago-$order-$size-host.json"
    fi
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$runtime_modules" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/wago-$order-$size.jsonl"
  done
done
