#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
suite=${AS_SIMD_BITWISE_SUITE:-bitwise-sparse}
modules=${AS_SIMD_BITWISE_MODULES:-build/$suite}
source_file=corpora/bitmap/sparse.ts
kernel_count=3
case "$suite" in
  bitwise-sparse) candidates="sparse4 sparse8" ;;
  bitwise-adaptive) candidates=adaptive ;;
  bitwise-resume) candidates="adaptive resume" ;;
  neutral-audio) candidates=resume; source_file=corpora/stream-order/neutral-audio.ts; kernel_count=2 ;;
  neutral-copy) candidates="vector mixed"; source_file=corpora/bitmap/neutral-copy.ts; kernel_count=4 ;;
  neutral-copy-resume) candidates="vector resume resume-mixed"; source_file=corpora/bitmap/neutral-copy.ts; kernel_count=4 ;;
  neutral-bitmap) candidates=auto; source_file=corpora/bitmap/neutral-bitmap.ts ;;
  neutral-intersection) candidates=auto; source_file=corpora/bitmap/intersection.ts; kernel_count=1 ;;
  stable-average) candidates="equal rounded"; source_file=corpora/frame-blend/stable.ts; kernel_count=2 ;;
  fixed-point-maps) candidates=auto; source_file=corpora/bitmap/fixed-point-maps.ts ;;
  parity-update) candidates="hand adaptive resume auto"; source_file=corpora/bitmap/parity-update.ts; kernel_count=2 ;;
  parity-alias) candidates=auto; source_file=corpora/bitmap/parity-update.ts; kernel_count=2 ;;
  *) exit 2 ;;
esac
for arch in "$@"; do
  if [ "$suite" = parity-alias ] || [ "$suite" = stable-average ]; then [ "$arch" = arm64 ] || exit 2; fi
  for engine in ${AS_SIMD_BITWISE_ENGINES:-v8 jsc wago}; do
    dir="$modules/$arch/$engine"
    mkdir -p "$dir"
    for variant in plain control $candidates; do
      set -- --transform ./transform
      adaptive=0
      hand=0
      case "$variant" in
        plain) set --; group= ;;
        hand) set --; group=; hand=1 ;;
        control) group= ;;
        adaptive) group=; adaptive=1 ;;
        resume) group=; adaptive=2 ;;
        auto) group= ;;
        equal|rounded|vector|mixed|resume-mixed) group= ;;
        *) group=$variant ;;
      esac
      if [ "$suite" = parity-update ]; then set -- "$@" --use "HAND=$hand"; fi
      if [ "$suite" = parity-alias ]; then set -- "$@" --enable bulk-memory --use HAND=0; fi
      (
        export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SPARSE_UPDATES="$adaptive"
        if [ "$suite" = neutral-copy ] || [ "$suite" = neutral-copy-resume ]; then
          unset AS_SIMD_SPARSE_UPDATES
          case "$variant" in
            vector) export AS_SIMD_NEUTRAL_COPY=simd ;;
            mixed) export AS_SIMD_NEUTRAL_COPY=mixed ;;
            resume|resume-mixed) export AS_SIMD_NEUTRAL_COPY="$variant" ;;
            *) export AS_SIMD_NEUTRAL_COPY=0 ;;
          esac
        fi
        if [ "$suite" = fixed-point-maps ]; then
          unset AS_SIMD_FIXED_POINT_MAPS AS_SIMD_SPARSE_UPDATES
          if [ "${AS_SIMD_FIXED_POINT_OUTPUT_PREFIX:-0}" = 1 ]; then
            if [ "$variant" = auto ]; then export AS_SIMD_UNIFORM_OUTPUT_PREFIX=1;
            else unset AS_SIMD_UNIFORM_OUTPUT_PREFIX; fi
          elif [ "$variant" = control ]; then export AS_SIMD_FIXED_POINT_MAPS=0; fi
        fi
        if [ -n "$group" ]; then export AS_SIMD_GROUPED_STORES="$group"; else unset AS_SIMD_GROUPED_STORES; fi
        if [ "$suite" = neutral-audio ] && [ "$variant" = resume ] &&
            [ "${AS_SIMD_AUDIO_PROFILE:-experimental}" = selected ]; then unset AS_SIMD_SPARSE_UPDATES; fi
        if [ "$variant" = auto ]; then unset AS_SIMD_SPARSE_UPDATES; fi
        if [ "$suite" = stable-average ]; then
          unset AS_SIMD_SPARSE_UPDATES
          export AS_SIMD_STABLE_AVERAGE="$variant"
        fi
        if [ "$suite" = parity-alias ]; then
          unset AS_SIMD_SPARSE_UPDATES AS_SIMD_BULK_ALIAS_XOR
          if [ "$variant" = control ]; then export AS_SIMD_BULK_ALIAS_XOR=0; fi
        fi
        node_modules/.bin/asc "$source_file" --config none --enable simd -O3 --exportRuntime \
          "$@" -o "$dir/$variant.wasm" --textFile "$dir/$variant.wat"
      )
    done
    for variant in $candidates; do
      if [ "$variant" = hand ] || { [ "$variant" = auto ] && [ "$arch" != arm64 ]; }; then continue; fi
      if [ "$suite" = neutral-copy ] || [ "$suite" = neutral-copy-resume ]; then
        label=as-simd-neutral-copy-scan
        case "$variant" in resume*) label=as-simd-neutral-copy-dense ;; esac
        awk -v label="$label" -v count="$kernel_count" '
          /loop / && $0 ~ (label "$") { found++ } END { exit found != count }' "$dir/$variant.wat"
        continue
      fi
      if [ "$suite" = fixed-point-maps ] && [ "${AS_SIMD_FIXED_POINT_OUTPUT_PREFIX:-0}" = 1 ]; then
        test "$(rg -c '^ +loop .*as-simd-uniform-output$' "$dir/$variant.wat")" -eq "$kernel_count"
        test "$(rg -c '^ +memory.fill$' "$dir/$variant.wat")" -eq \
          "$(($(rg -c '^ +memory.fill$' "$dir/control.wat") + kernel_count))"
        continue
      fi
      width=${variant#sparse}
      label=as-simd-grouped-stores
      case "$variant" in
        adaptive|resume|auto|equal|rounded)
          label=as-simd-sparse-$variant
          if [ "$variant" != adaptive ]; then label=as-simd-sparse-resume; fi
          if [ "$engine" = wago ]; then width=8; else width=4; fi ;;
      esac
      if [ "$suite" = fixed-point-maps ]; then label=as-simd-fixed-point; width=8; fi
      averages_before=-1
      if [ "$variant" = equal ]; then averages_before=0; fi
      if [ "$variant" = rounded ]; then averages_before=$width; fi
      if ! awk -v width="$width" -v label="$label" -v kernels="$kernel_count" -v expected="$averages_before" '
        /loop / && $0 ~ (label "$") { active = 1; before = 0; stores = 0; tested = 0; averages = 0 }
        active && /v128.any_true/ { tested++ }
        active && !tested && /v128.store/ { before++ }
        active && !tested && /avgr_u/ { averages++ }
        active && /v128.store/ { stores++ }
        /br_if / && $0 ~ (label "$") {
          if (tested != 1 || before || stores != width || (expected >= 0 && averages != expected)) bad = 1
          active = 0
          groups++
        }
        END { exit bad || groups != kernels }
      ' "$dir/$variant.wat"; then
        echo "Expected each sparse group to test its delta before storing for $arch-$engine-$variant" >&2
        exit 1
      fi
      if [ "$label" = as-simd-sparse-resume ] || [ "$suite" = fixed-point-maps ]; then
        rg -q "br(_if)? .*${label}-dense" "$dir/$variant.wat"
      fi
    done
    set -- "$dir/plain.wasm" "$dir/control.wasm"
    for variant in $candidates; do set -- "$@" "$dir/$variant.wasm"; done
    if [ "$suite" = neutral-copy ] || [ "$suite" = neutral-copy-resume ]; then set -- --neutral-copy "$@"; fi
    if [ "$suite" = fixed-point-maps ] && [ "${AS_SIMD_FIXED_POINT_OUTPUT_PREFIX:-0}" = 1 ]; then
      set -- --uniform-output "$@"
    fi
    node corpora/stream-order/traps.mjs --large-groups --sparse-inputs "$@"
    if [ "$suite" = parity-alias ]; then
      test "$(rg -c '^\s+memory.copy$' "$dir/auto.wat")" -eq "$kernel_count"
      ! rg -q '^\s+memory.copy$' "$dir/control.wat"
      for variant in plain auto; do
        set --
        if [ "$variant" = auto ]; then set -- --transform ./transform; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/bitmap/check-grouped.ts \
          --config none --enable simd --enable bulk-memory -O3 "$@" \
          -o "$dir/live-$variant.wasm" --textFile "$dir/live-$variant.wat"
      done
      rg -q '^\s+memory.copy$' "$dir/live-auto.wat"
      node corpora/stream-order/traps.mjs --large-groups "$dir/live-plain.wasm" "$dir/live-auto.wasm"
    fi
    if [ "$suite" = bitwise-resume ]; then
      node_modules/.bin/asc corpora/bitmap/check-grouped.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SPARSE_UPDATES=2 \
        node_modules/.bin/asc corpora/bitmap/check-grouped.ts --config none --enable simd -O3 --transform ./transform \
        -o "$dir/live-resume.wasm" --textFile "$dir/live-resume.wat"
      rg -q 'br(_if)? .*as-simd-sparse-resume-dense' "$dir/live-resume.wat"
      node corpora/stream-order/traps.mjs --large-groups --sparse-inputs "$dir/live-plain.wasm" "$dir/live-resume.wasm"
    fi
  done
done
