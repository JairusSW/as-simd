#!/bin/sh
set -eu
arch=$1
engine=$2
input=$3
out=$4
shift 4
mode=${1:-}
case "$mode" in --direct|--preset|--join|--diamond|--statistics|--fingerprint|--fingerprint-helpers|--fingerprint-default|--fingerprint-sources|--fingerprint-sources-default|--fingerprint-shared-compare|--fingerprint-pipeline|--fingerprint-float|--fingerprint-fallback|--fingerprint-lanes|--fingerprint-fused|--fingerprint-scratch|--fingerprint-three-channel) shift ;; esac
candidate=grouped
suite=map-outputs
outputs=2
dir=${AS_SIMD_FANOUT_MODULES:-build/map-fanout}/$arch-$engine
if [ "$mode" = --preset ]; then
  candidate=default
  suite=map-outputs-preset
elif [ "$mode" = --join ]; then
  candidate=default
  suite=map-outputs-join
  outputs=3
elif [ "$mode" = --diamond ]; then
  candidate=default
  suite=map-outputs-diamond
  outputs=4
elif [ "$mode" = --statistics ]; then
  candidate=default
  suite=map-outputs-statistics
elif [ "$mode" = --fingerprint ] || [ "$mode" = --fingerprint-default ]; then
  suite=map-fingerprint
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/fingerprint}/$arch-$engine
elif [ "$mode" = --fingerprint-helpers ]; then
  suite=map-fingerprint-helpers
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/fingerprint-helpers}/$arch-$engine
elif [ "$mode" = --fingerprint-pipeline ]; then
  suite=map-fingerprint-pipeline
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/fingerprint-pipeline}/$arch-$engine
elif [ "$mode" = --fingerprint-float ]; then
  suite=float-fingerprint
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/float-fingerprint}/$arch-$engine
elif [ "$mode" = --fingerprint-fallback ]; then
  suite=float-fallback
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/float-fingerprint/fallback}/$arch-$engine
elif [ "$mode" = --fingerprint-lanes ]; then
  suite=float-lanes
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/float-fingerprint/float-lanes}/$arch-$engine
elif [ "$mode" = --fingerprint-fused ]; then
  suite=float-fused
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/float-fingerprint/float-fused}/$arch-$engine
elif [ "$mode" = --fingerprint-scratch ]; then
  suite=float-scratch
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/float-fingerprint/float-scratch}/$arch-$engine
elif [ "$mode" = --fingerprint-three-channel ]; then
  suite=three-channel-fingerprint
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/three-channel}/$arch-$engine
elif [ "$mode" = --fingerprint-sources ] || [ "$mode" = --fingerprint-sources-default ] ||
    [ "$mode" = --fingerprint-shared-compare ]; then
  suite=map-fingerprint-sources
  dir=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/fingerprint-sources}/$arch-$engine
fi
if [ "$mode" = --fingerprint-sources-default ]; then
  case "$arch-$engine" in
    arm64-v8|arm64-jsc) ;;
    *) echo "The default shared-load profiles target ARM64 V8 and JavaScriptCore" >&2; exit 2 ;;
  esac
fi
if [ "$mode" = --fingerprint-shared-compare ] && [ "$engine" = wago ]; then
  echo "The shared-load pair comparison uses the V8 or JavaScriptCore runner" >&2
  exit 2
fi
if [ "$mode" = --fingerprint-default ] && [ "$arch-$engine" != x64-jsc ]; then
  echo "The default packed fingerprint profile targets x64-jsc" >&2
  exit 2
fi
mkdir -p "$out"
case "$engine" in
  v8) program=node ;;
  jsc) program=bun ;;
  wago) program=${WAGO_STREAM_RUNNER:?Set WAGO_STREAM_RUNNER to the stream benchmark executable} ;;
  *) exit 2 ;;
esac
if [ "$#" -eq 0 ]; then
  if [ "$mode" = --direct ]; then
    set -- 64 256 512 1024 4096 65536 1048576
  elif [ "$mode" = --fingerprint-default ]; then
    set -- 512 1024 65536 1048576
  else
    set -- 1024 65536 1048576
  fi
fi
for size in "$@"; do
  for order in forward reverse; do
    if [ "$engine" = wago ]; then
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$program" "$dir" "$input" "$order" \
        "${WAGO_STREAM_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}" "$suite" \
        > "$out/$arch-wago-$order-$size.jsonl"
      continue
    fi
    if [ "$mode" = --fingerprint-default ]; then
      pairs="plain:default"
      if [ "$size" -ge 1024 ]; then pairs="$pairs grouped:default hand-words:default"; fi
      round=33554432
    elif [ "$mode" = --fingerprint-helpers ]; then
      pairs="plain:packed prior:packed"
      round=33554432
    elif [ "$mode" = --fingerprint ]; then
      pairs="plain:grouped plain:words hand4:grouped grouped:words2 grouped:words grouped:word-pack hand-words:words"
      round=33554432
    elif [ "$mode" = --fingerprint-sources-default ]; then
      pairs="plain:default hand-gather:default hand-words:default words:default"
      round=33554432
    elif [ "$mode" = --fingerprint-pipeline ]; then
      pairs="pipeline-index:pipeline-vector"
      round=33554432
    elif [ "$mode" = --fingerprint-float ]; then
      pairs="plain:direct plain:default plain:pipeline-shared hand:pipeline-shared extract:pipeline-shared
        pipeline-index:pipeline-shared pipeline-vector:pipeline-shared pipeline-first:pipeline-shared"
      round=33554432
    elif [ "$mode" = --fingerprint-fallback ]; then
      pairs="direct:default default:words words:inline plain:inline hand:inline plain:auto hand:auto words:auto"
      round=8388608
    elif [ "$mode" = --fingerprint-lanes ]; then
      pairs="plain:lanes hand:lanes auto:lanes"
      round=8388608
    elif [ "$mode" = --fingerprint-fused ]; then
      pairs="plain:fused hand:fused lanes:fused"
      round=8388608
    elif [ "$mode" = --fingerprint-scratch ]; then
      pairs="fused:local fused:fp fused:private hand:local hand:fp hand:private"
      round=8388608
    elif [ "$mode" = --fingerprint-three-channel ]; then
      pairs="plain:default control:default hand:default index:default"
      if [ "$arch" = x64 ]; then pairs="$pairs plain:vector hand:vector default:vector"; fi
      round=8388608
    elif [ "$mode" = --fingerprint-shared-compare ]; then
      pairs="default:word-extract hand-gather:word-extract word-gather:word-extract"
      round=33554432
    elif [ "$mode" = --fingerprint-sources ]; then
      pairs="plain:word-gather plain:word-extract words:word-gather words:word-extract word-pack:word-extract hand-gather:word-gather"
      round=33554432
    elif [ "$mode" = --join ] || [ "$mode" = --diamond ]; then
      pairs="plain:default control:default hand4:default interleaved:default"
      round=33554432
    elif [ "$mode" = --statistics ]; then
      pairs="plain:default control:default hand4:default packed:default"
      round=33554432
    elif [ "$mode" = --direct ] || [ "$mode" = --preset ]; then
      pairs="hand4:$candidate"
      if [ "$size" -le 4096 ] || [ "$mode" = --preset ]; then pairs="plain:$candidate $pairs"; fi
      round=33554432
      if [ "$size" -lt 1024 ]; then round=4194304; fi
    else
      pairs="plain:control plain:hand plain:hand4 plain:hand-mixed plain:interleaved plain:grouped plain:mixed plain:extract"
      round=33554432
    fi
    for pair in $pairs; do
      first=$dir/${pair%:*}.wasm
      second=$dir/${pair#*:}.wasm
      label=${pair#*:}
      case "$mode" in --direct|--preset|--join|--diamond|--statistics) label=${pair%:*} ;; esac
      case "$mode" in --fingerprint*)
        label=${pair%:*}-to-${pair#*:}
      ;; esac
      if [ "$order" = reverse ]; then swap=$first; first=$second; second=$swap; fi
      "$program" corpora/applications/run.mjs "$first" "$second" "$input" "$size" "$round" "$outputs" \
        > "$out/$arch-$engine-$label-$order-$size.jsonl"
    done
  done
done
