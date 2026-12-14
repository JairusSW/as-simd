#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
suite=stream-tiles
root=build/stream-tiles
profiles="plain hand loads8r tiles4 tiles8 tiles8r"
engines="node bun"
runWago=true
outputSpans=1
if [ "${1:-}" = --chacha-rounds ]; then
  shift
  suite=chacha-rounds
  root="build/$suite"
  profiles="plain auto hand two"
elif [ "${1:-}" = --chacha-interleave ]; then
  shift
  suite=chacha-interleave
  root=build/chacha-rounds
  profiles="plain interleave interleave-hand"
elif [ "${1:-}" = --chacha-widths ]; then
  shift
  suite=chacha-widths
  root=build/chacha-widths
  profiles="plain blocks3 blocks4 blocks2x2 blocks4x2 transpose transpose2 blocks4-hand blocks4x2-hand"
elif [ "${1:-}" = --chacha-transpose ]; then
  shift
  suite=chacha-transpose
  root=build/chacha-transpose
  profiles="plain preferred preferred-hand"
elif [ "${1:-}" = --map-forward-windows ] || [ "${1:-}" = --map-forward-windows-tuned ]; then
  suite=${1#--}
  shift
  root="build/$suite"
  profiles="hand register1 register2 register4 register8 memory4"
  if [ "$suite" = map-forward-windows-tuned ]; then
    profiles="hand8 memory8 selected selected-hand selected-control"
  fi
  outputSpans=2
  export AS_SIMD_BUFFER_PHASE=0
elif [ "${1:-}" = --preset ]; then
  shift
  suite=stream-tile-preset
  profiles="plain hand auto"
elif [ "${1:-}" = --byte-alignment ] || [ "${1:-}" = --lane-alignment ] ||
    [ "${1:-}" = --alignment-anchor ] || [ "${1:-}" = --alignment-in-place ] ||
    [ "${1:-}" = --alignment-selected ] || [ "${1:-}" = --alignment-unary ] || [ "${1:-}" = --alignment-width ]; then
  suite=${1#--}
  shift
  root="build/$suite"
  profiles="align4 align8"
  if [ "$suite" = alignment-anchor ]; then profiles="store4 load4"; fi
  if [ "$suite" = alignment-in-place ]; then
    profiles=place4
    export AS_SIMD_OUTPUT_ALIAS=first-input
  fi
  if [ "$suite" = alignment-selected ]; then profiles=current; fi
  if [ "$suite" = alignment-unary ]; then
    profiles=current
    runWago=false
  fi
  if [ "$suite" = alignment-width ]; then profiles="align1 align2 align4"; fi
elif [ "${1:-}" = --outline ]; then
  shift
  suite=stream-outlined
  root=build/stream-outlined
  profiles=outline
elif [ "${1:-}" = --mixed-two-source ] || [ "${1:-}" = --mixed-two-source-inputs ]; then
  suite=${1#--}
  shift
  root=build/alu-mix/two-source
  profiles="hand gp-loads vector-loads gp-loads-hand vector-loads-hand"
  if [ "$suite" = mixed-two-source-inputs ]; then
    profiles="$profiles vector-inputs inputs-gp-store vector-inputs-vs-loads inputs-vs-vector inputs-vs-gp inputs-gp-store-hand vector-inputs-hand simd all-gp gp-loads-vs-simd inputs-gp-vs-simd gp-loads-vs-all inputs-gp-vs-all"
  fi
  export AS_SIMD_BUFFER_PHASE=0
elif [ "${1:-}" = --pipeline ]; then
  shift
  suite=stream-pipeline
  root=build/stream-pipeline
  profiles="plain hand tiles4 tiles8r pipeline4 pipeline8r"
elif [ "${1:-}" = --ternary ] || [ "${1:-}" = --ternary-preset ] ||
    [ "${1:-}" = --ternary-addressing ] || [ "${1:-}" = --ternary-pipeline ] || [ "${1:-}" = --ternary-tile ] ||
    [ "${1:-}" = --ternary-tile-preset ]; then
  mode=$1
  shift
  suite=stream-ternary
  root=${AS_SIMD_TERNARY_MODULES:-build/stream-ternary}
  profiles="plain hand loads4r pairs4m gp4 fold4r fold8r fold16r"
  if [ "$mode" = --ternary-pipeline ]; then
    root=${AS_SIMD_TERNARY_MODULES:-build/stream-ternary-pipeline}
    suite=stream-ternary-pipeline
    profiles="plain hand fold4pipe fold8pipe"
  elif [ "$mode" = --ternary-tile ]; then
    root=${AS_SIMD_TERNARY_MODULES:-build/stream-ternary-tile}
    suite=stream-ternary-tile
    profiles="plain hand fold4tile fold8tile fold16tile"
    export AS_SIMD_BUFFER_PHASE="${AS_SIMD_BUFFER_PHASE:-0}"
  elif [ "$mode" = --ternary-tile-preset ]; then
    root=${AS_SIMD_TERNARY_MODULES:-build/stream-ternary-tile-preset}
    suite=stream-ternary-tile-preset
    profiles="auto auto-hand auto-plain"
    engines=bun
    runWago=false
    export AS_SIMD_BUFFER_PHASE="${AS_SIMD_BUFFER_PHASE:-0}"
  elif [ "$mode" = --ternary-addressing ]; then
    root=${AS_SIMD_TERNARY_MODULES:-build/stream-ternary-addressing}
    suite=stream-ternary-preset
    profiles="auto auto-hand"
  elif [ "$mode" = --ternary-preset ]; then
    profiles="auto auto-hand"
    if [ "$arch" = arm64 ]; then
      engines=node
      runWago=false
    else
      suite=stream-ternary-preset
      engines=bun
    fi
  fi
elif [ "${1:-}" = --pipeline-compact ]; then
  shift
  suite=stream-pipeline-compact
  root=build/stream-pipeline
  profiles=pipeline4c
elif [ "${1:-}" = --saturating-gain ]; then
  shift
  suite=saturating-gain
  root="build/$suite"
  profiles="plain auto auto-hand"
  export AS_SIMD_BUFFER_PHASE=0
elif [ "${1:-}" = --pairs ] || [ "${1:-}" = --pairs-preset ]; then
  mode=$1
  shift
  suite=stream-pairs
  root=build/stream-pairs
  profiles="plain hand pairs4 pairs8 pairs8r pairs4m"
  if [ "$mode" = --pairs-preset ]; then
    [ "$arch" = arm64 ] || exit 2
    profiles="plain hand auto auto-hand"
    engines=node
    runWago=false
  fi
fi
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
mkdir -p "$out"
for size in "$@"; do
  for order in forward reverse; do
    for engine in $engines; do
      hint=v8
      if [ "$engine" = bun ]; then hint=jsc; fi
      dir="$root/$arch/$hint"
      for profile in $profiles; do
        first=$dir/control.wasm
        second=$dir/$profile.wasm
        if [ "$suite" = mixed-two-source ] || [ "$suite" = mixed-two-source-inputs ]; then
          first=$dir/plain.wasm
          case "$profile" in
            *-hand) first=$dir/hand.wasm; second=$dir/${profile%-hand}.wasm ;;
            vector-inputs-vs-loads) first=$dir/vector-loads.wasm; second=$dir/vector-inputs.wasm ;;
            inputs-vs-vector) first=$dir/vector-inputs.wasm; second=$dir/inputs-gp-store.wasm ;;
            inputs-vs-gp) first=$dir/gp-loads.wasm; second=$dir/inputs-gp-store.wasm ;;
            gp-loads-vs-simd) first=$dir/simd.wasm; second=$dir/gp-loads.wasm ;;
            inputs-gp-vs-simd) first=$dir/simd.wasm; second=$dir/inputs-gp-store.wasm ;;
            gp-loads-vs-all) first=$dir/all-gp.wasm; second=$dir/gp-loads.wasm ;;
            inputs-gp-vs-all) first=$dir/all-gp.wasm; second=$dir/inputs-gp-store.wasm ;;
          esac
        fi
        if [ "$profile" = auto-hand ]; then
          first=$dir/hand.wasm
          if [ "$suite" = saturating-gain ]; then first=$dir/hand-auto.wasm; fi
          second=$dir/auto.wasm
        fi
        if [ "$suite" = stream-ternary-tile-preset ] && [ "$profile" = auto-plain ]; then
          first=$dir/plain.wasm
          second=$dir/auto.wasm
        fi
        if [ "$profile" = interleave-hand ]; then
          first=$dir/two.wasm
          second=$dir/interleave.wasm
        fi
        if [ "$suite" = chacha-widths ]; then
          first=$dir/interleave.wasm
          case "$profile" in
            blocks4-hand) first=$dir/hand4.wasm; second=$dir/blocks4.wasm ;;
            blocks4x2-hand) first=$dir/hand4x2.wasm; second=$dir/blocks4x2.wasm ;;
          esac
        fi
        if [ "$suite" = chacha-transpose ]; then
          first=$dir/interleave.wasm
          if [ "$profile" = preferred-hand ]; then
            first=$dir/hand.wasm
            second=$dir/preferred.wasm
          fi
        fi
        case "$suite" in
          map-forward-windows*) first=$dir/plain.wasm ;;
        esac
        if [ "$suite" = map-forward-windows-tuned ]; then
          case "$profile" in
            selected-hand) first=$dir/hand8.wasm; second=$dir/selected.wasm ;;
            selected-control) first=$dir/control.wasm; second=$dir/selected.wasm ;;
          esac
        fi
        if [ "$suite" = stream-pipeline-compact ]; then first=$dir/pipeline4.wasm; fi
        if [ "$order" = reverse ]; then
          tmp=$first
          first=$second
          second=$tmp
        fi
        "$engine" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 33554432 "$outputSpans" \
          > "$out/$arch-$suite-$profile-$engine-$order-$size.jsonl"
      done
    done
    if "$runWago"; then
      if [ "$suite" = stream-outlined ] || [ "$suite" = mixed-two-source ] || [ "$suite" = mixed-two-source-inputs ] ||
          [ "$suite" = stream-ternary-tile ] || [ "$suite" = chacha-widths ] || [ "$suite" = chacha-transpose ] ||
          [ "$suite" = map-forward-windows ] || [ "$suite" = map-forward-windows-tuned ]; then
        node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$out/$arch-$suite-wago-$order-$size-host.json"
      fi
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
        > "$out/$arch-$suite-wago-$order-$size.jsonl"
    fi
  done
done
