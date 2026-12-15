#!/bin/sh
set -eu
profile=$1
suite=${2:-fusion}
target=${profile%-*}
engine=${profile#*-}
case "$suite" in
  fusion) source=index; modes="plain hand control auto";;
  masked) source=masked; modes="plain hand control auto";;
  masked-locals|masked-fused-loads|masked-exact-inputs|masked-exact-loads) source=masked; modes="plain hand control auto default";;
  masked-word-exact-inputs) source=masked-words; modes="plain hand control auto default";;
  chain) source=chains; modes="plain hand hand4 control prior auto";;
  channel-chain|word-channel-chain) source=channel-chains; modes="plain hand control auto";;
  word-chain) source=chains; modes="plain hand control prior auto";;
  word-uniform) source=chains; modes="control extrema saturation auto";;
  clamp) source=chains; modes="plain hand4 control auto";;
  reduction|reduction4) source=reductions; modes="plain hand control auto";;
  statistics|statistics-packed|statistics-batch|statistics-sum|statistics-split|statistics-loads|statistics-mixed-counts) source=statistics; modes="plain hand control auto";;
  *) exit 2;;
esac
dir="${AS_SIMD_MAP_BUILD_DIR:-build/map-$suite}/$profile"
split=${AS_SIMD_MAP_SPLIT_EXTREMA:-2}
asc=node_modules/.bin/asc
portable_word_channel=${AS_SIMD_MAP_PORTABLE_WORD_CHANNEL:-0}
compile() (
  if [ "$portable_word_channel" = 1 ]; then
    unset AS_SIMD_TARGET AS_SIMD_ENGINE
  else
    export AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine"
  fi
  "$asc" "$@"
)
mkdir -p "$dir"
if [ "$suite" = chain ] || [ "$suite" = word-chain ]; then
  prior="$dir/prior-transform"
  mkdir -p "$prior"
  if [ "$suite" = word-chain ]; then
    git archive d012ead9 assembly transform/lib transform/package.json | tar -xf - -C "$prior"
  else
    git archive 50545724465e08c1a59f806867f41a6cb0099418 transform/lib transform/package.json | tar -xf - -C "$prior"
  fi
fi
for mode in $modes; do
  hand=0
  file="$source"
  unset AS_SIMD_MAP_FUSION
  unset AS_SIMD_FLOAT_CLAMP
  unset AS_SIMD_WORD_UNIFORM_EXTREMA AS_SIMD_WORD_UNIFORM_SATURATION
  unset AS_SIMD_MAP_SPLIT_EXTREMA
  export AS_SIMD_MAP_REDUCTION=0
  if [ "$suite" = channel-chain ]; then
    export AS_SIMD_MAP_BYTE_PERMUTATIONS=0
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_BYTE_PERMUTATIONS="${AS_SIMD_MAP_BYTE_CANDIDATE:-1}"; fi
    unset AS_SIMD_MAP_BYTE_BATCH
    if [ "${AS_SIMD_MAP_CHANNEL_BATCH:-0}" != 0 ]; then
      case "$mode" in
        control) export AS_SIMD_MAP_BYTE_PERMUTATIONS=swizzle AS_SIMD_MAP_BYTE_BATCH=simd4 ;;
        auto) export AS_SIMD_MAP_BYTE_PERMUTATIONS=swizzle AS_SIMD_MAP_BYTE_BATCH="$AS_SIMD_MAP_CHANNEL_BATCH" ;;
      esac
    fi
  fi
  export AS_SIMD_MAP_EXTRA_REDUCTIONS=0
  if [ "$suite" = reduction ] && [ "$mode" = auto ]; then export AS_SIMD_MAP_REDUCTION=1; fi
  if [ "$suite" = reduction4 ]; then
    if [ "$mode" = control ]; then export AS_SIMD_MAP_REDUCTION=1; fi
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_REDUCTION=4; fi
  fi
  if [ "$suite" = statistics ]; then
    export AS_SIMD_MAP_REDUCTION=4
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_EXTRA_REDUCTIONS=1; fi
  fi
  if [ "$suite" = statistics-packed ]; then
    export AS_SIMD_MAP_REDUCTION=4
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_EXTRA_REDUCTIONS=pack; fi
    if [ "$mode" = control ]; then export AS_SIMD_MAP_EXTRA_REDUCTIONS=1; fi
  fi
  if [ "$suite" = statistics-batch ]; then
    export AS_SIMD_MAP_REDUCTION=4
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_EXTRA_REDUCTIONS=batch; fi
    if [ "$mode" = control ]; then export AS_SIMD_MAP_EXTRA_REDUCTIONS=pack; fi
  fi
  if [ "$suite" = statistics-sum ]; then
    export AS_SIMD_MAP_REDUCTION=4
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_EXTRA_REDUCTIONS=batch-sum; fi
    if [ "$mode" = control ]; then export AS_SIMD_MAP_EXTRA_REDUCTIONS=batch; fi
  fi
  if [ "$suite" = statistics-split ]; then
    export AS_SIMD_MAP_REDUCTION=4
    export AS_SIMD_MAP_EXTRA_REDUCTIONS=batch-sum
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_SPLIT_EXTREMA="$split"; fi
  fi
  if [ "$suite" = statistics-loads ]; then
    export AS_SIMD_MAP_REDUCTION=4 AS_SIMD_MAP_EXTRA_REDUCTIONS=batch-sum
    export AS_SIMD_MAP_REDUCTION_LOADS="${AS_SIMD_MAP_LOAD_CONTROL:-0}"
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_REDUCTION_LOADS="${AS_SIMD_MAP_LOAD_SCHEDULE:-staged-end}"; fi
  fi
  if [ "$suite" = statistics-mixed-counts ]; then
    export AS_SIMD_MAP_REDUCTION=4 AS_SIMD_MAP_EXTRA_REDUCTIONS=batch-sum AS_SIMD_MAP_COUNT_SCHEDULE=simd
    if [ "$mode" = auto ]; then export AS_SIMD_MAP_COUNT_SCHEDULE="${AS_SIMD_MAP_COUNT_CANDIDATE:-mixed}"; fi
  fi
  if [ "$suite" != clamp ] || [ "$mode" = control ]; then export AS_SIMD_FLOAT_CLAMP=0; fi
  set -- --transform ./transform
  case "$mode" in
    plain) set --;;
    hand) set --; hand=1;;
    hand4)
      set --
      if [ "$suite" = clamp ]; then file=clamp-hand; else hand=4; fi;;
    prior) set -- --transform "./$prior/transform";;
    control) case "$suite" in fusion|chain|masked) export AS_SIMD_MAP_FUSION=0;; esac;;
  esac
  if [ "$suite" = masked-locals ]; then
    export AS_SIMD_GROUPED_LOCALS=0
    case "$mode" in
      control) hand=2 ;;
      auto) hand=2; export AS_SIMD_GROUPED_LOCALS="${AS_SIMD_MAP_LOCAL_WIDTH:-4}" ;;
      default) hand=2; unset AS_SIMD_GROUPED_LOCALS ;;
    esac
  fi
  if [ "$suite" = masked-fused-loads ]; then
    unset AS_SIMD_GROUPED_LOCALS
    if [ "$mode" = auto ]; then export AS_SIMD_GROUPED_LOCALS="${AS_SIMD_MAP_LOCAL_WIDTH:-4e}"; fi
    if [ "$mode" = control ] && [ "$target" = arm64 ] && [ "$engine" = wago ]; then
      export AS_SIMD_GROUPED_LOCALS=4r
    fi
  fi
  if [ "$suite" = masked-exact-inputs ]; then
    export AS_SIMD_MAP_EXACT_INPUTS=0
    export AS_SIMD_EXACT_MAP_LOADS=0 AS_SIMD_EXACT_MAP_CURSORS=0
    case "$mode" in
      hand) hand=3 ;;
      auto) export AS_SIMD_MAP_EXACT_INPUTS=1 ;;
      default) unset AS_SIMD_MAP_EXACT_INPUTS AS_SIMD_EXACT_MAP_LOADS AS_SIMD_EXACT_MAP_CURSORS ;;
    esac
  fi
  if [ "$suite" = masked-exact-loads ]; then
    export AS_SIMD_EXACT_MAP_LOADS=0 AS_SIMD_EXACT_MAP_CURSORS=0
    if [ "$target" = x64 ]; then export AS_SIMD_MAP_EXACT_INPUTS=0; fi
    case "$mode" in
      hand) hand=3 ;;
      auto)
        if [ "$target" = x64 ]; then export AS_SIMD_MAP_EXACT_INPUTS=1; fi
        export AS_SIMD_EXACT_MAP_LOADS="${AS_SIMD_MAP_EXACT_LOAD_MODE:-4e}"
        export AS_SIMD_EXACT_MAP_CURSORS="${AS_SIMD_MAP_SHARE_EXACT_CURSORS:-1}"
        ;;
      default) unset AS_SIMD_MAP_EXACT_INPUTS AS_SIMD_EXACT_MAP_LOADS AS_SIMD_EXACT_MAP_CURSORS ;;
    esac
  fi
  if [ "$suite" = word-channel-chain ]; then
    export AS_SIMD_WORD_BYTE_MAP_CHAIN=0
    case "$mode" in
      plain) set -- --enable simd ;;
      hand) set -- --disable simd --transform ./transform; file=channel-chains-word-hand ;;
      control) set -- --disable simd "$@" ;;
      auto) set -- --disable simd "$@"; export AS_SIMD_WORD_BYTE_MAP_CHAIN="${AS_SIMD_MAP_WORD_CHANNEL_WIDTH:-4}" ;;
    esac
    if [ "$portable_word_channel" = 1 ]; then
      export AS_SIMD_WORD_REPLICATE_MASK=0
      if [ "$mode" = auto ]; then export AS_SIMD_WORD_REPLICATE_MASK=1; fi
    elif [ "${AS_SIMD_MAP_WORD_REPLICATION:-0}" = 1 ]; then
      export AS_SIMD_WORD_REPLICATE_MASK=0
      case "$mode" in
        control) export AS_SIMD_WORD_BYTE_MAP_CHAIN="${AS_SIMD_MAP_WORD_CHANNEL_WIDTH:-4}" ;;
        auto) export AS_SIMD_WORD_REPLICATE_MASK=1 ;;
      esac
    fi
  elif [ "$suite" = masked-word-exact-inputs ]; then
    case "$mode" in
      plain) set -- --enable simd ;;
      hand) set -- --enable simd; hand=3 ;;
      control|auto|default)
        set -- --disable simd "$@"
        export AS_SIMD_WORD_MAP_EXACT_INPUTS=0
        if [ "$mode" = auto ]; then export AS_SIMD_WORD_MAP_EXACT_INPUTS="${AS_SIMD_MAP_WORD_EXACT_MODE:-1}"; fi
        if [ "$mode" = default ]; then unset AS_SIMD_WORD_MAP_EXACT_INPUTS; fi
        ;;
    esac
  elif [ "$suite" = word-chain ]; then
    case "$mode" in
      control) set -- --transform ./transform --disable simd; export AS_SIMD_WORD_MAP_FUSION=0;;
      auto) set -- --transform ./transform --disable simd; export AS_SIMD_WORD_MAP_FUSION=1;;
      prior) set -- "$@" --disable simd; export AS_SIMD_WORD_MAP_FUSION=1;;
      hand) set -- --enable simd; hand=4;;
      *) set -- --enable simd;;
    esac
  elif [ "$suite" = word-uniform ]; then
    set -- --transform ./transform --disable simd
    export AS_SIMD_WORD_MAP_FUSION=1
    case "$mode" in extrema|auto) export AS_SIMD_WORD_UNIFORM_EXTREMA=1;; esac
    case "$mode" in saturation|auto) export AS_SIMD_WORD_UNIFORM_SATURATION=1;; esac
  else
    set -- --enable simd "$@"
  fi
  compile "corpora/map-fusion/$file.ts" --config none -O3 --use HANDWRITTEN="$hand" \
      --exportRuntime "$@" -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
done
case "$suite" in
  word-channel-chain)
    for mode in hand control auto; do
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$mode.wasm"
    done
    helper='^ +(\(func|block) \$.*ByteMap[0-9]+(\$[0-9]+)?( |$)'
    test "$(rg -c "$helper" "$dir/auto.wat")" -eq 3
    if [ "$portable_word_channel" != 1 ] && [ "${AS_SIMD_MAP_WORD_REPLICATION:-0}" = 1 ]; then
      rg -q 'i64.const 16843009$' "$dir/control.wat"
      rg -q 'i64.const 65793$' "$dir/auto.wat"
    fi
    if [ "$portable_word_channel" = 1 ]; then
      rg -q 'i64.const 65793$' "$dir/auto.wat"
    fi
    node corpora/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" "$dir/auto.wasm"
    node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/auto.wasm"
    "$asc" corpora/map-fusion/channel-chain-live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
    AS_SIMD_WORD_BYTE_MAP_CHAIN="${AS_SIMD_MAP_WORD_CHANNEL_WIDTH:-4}" \
      compile corpora/map-fusion/channel-chain-live.ts --config none --disable simd -O3 --transform ./transform \
      -o "$dir/live-auto.wasm" -t "$dir/live-auto.wat"
    test "$(rg -c "$helper" "$dir/live-auto.wat")" -eq 5
    node corpora/check.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
    node corpora/stream-order/traps.mjs --kernels=crossWordChannelMap,constantChannelMap,typedChannelMap \
      "$dir/live-plain.wasm" "$dir/live-auto.wasm"
    node corpora/map-fusion/check-channel-ranges.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
    if [ "$portable_word_channel" != 1 ] && [ "${AS_SIMD_MAP_WORD_CHANNEL_WIDTH:-4}" = 4 ] &&
      { [ -z "${AS_SIMD_WORD_REPLICATE_MASK+x}" ] ||
        { [ "${AS_SIMD_MAP_WORD_REPLICATION:-0}" = 1 ] && [ "$target" = arm64 ]; }; } &&
      { [ "$engine" = v8 ] || [ "$engine" = jsc ] || [ "$engine" = wago ]; }; then
      (
        unset AS_SIMD_WORD_BYTE_MAP_CHAIN AS_SIMD_WORD_REPLICATE_MASK
        AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/channel-chains.ts \
          --config none --disable simd -O3 --use HANDWRITTEN=0 --exportRuntime --transform ./transform \
          -o "$dir/default.wasm"
      )
      cmp "$dir/default.wasm" "$dir/auto.wasm"
    fi
    exit 0;;
  word-chain|word-uniform) exit 0;;
  masked)
    node corpora/map-fusion/check-masked.mjs "$dir/control.wasm" "$dir/auto.wasm" "$dir/auto.wat"
    node corpora/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" "$dir/auto.wasm"
    exit 0;;
  masked-locals)
    node corpora/map-fusion/check-masked.mjs "$dir/control.wasm" "$dir/auto.wasm" "$dir/auto.wat" locals "${AS_SIMD_MAP_LOCAL_WIDTH:-4}"
    exit 0;;
  masked-fused-loads)
    node corpora/map-fusion/check-masked.mjs "$dir/control.wasm" "$dir/auto.wasm" "$dir/auto.wat" \
      fused-locals "${AS_SIMD_MAP_LOCAL_WIDTH:-4e}" "$dir/plain.wasm"
    exit 0;;
  masked-exact-inputs)
    node corpora/map-fusion/check-masked.mjs "$dir/plain.wasm" "$dir/auto.wasm" "$dir/auto.wat" exact 4r "$dir/hand.wasm"
    exit 0;;
  masked-exact-loads)
    node corpora/map-fusion/check-masked.mjs "$dir/plain.wasm" "$dir/auto.wasm" "$dir/auto.wat" exact-loads 4e "$dir/hand.wasm"
    exit 0;;
  masked-word-exact-inputs)
    for profile in control auto default; do
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    done
    if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
      echo "The SIMD-free exact-input candidate did not change the module." >&2
      exit 1
    fi
    node corpora/map-fusion/check-masked.mjs "$dir/plain.wasm" "$dir/auto.wasm" "$dir/auto.wat" \
      word-exact "${AS_SIMD_MAP_WORD_EXACT_MODE:-1}" "$dir/control.wasm"
    exit 0;;
esac
if [ "$source" = statistics ]; then
  test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction-group4$' "$dir/auto.wat")" -eq 3
  if [ "$suite" = statistics-mixed-counts ]; then
    awk '/loop .*fused-reduction-group4$/ { group = 1; next }
      /br_if .*fused-reduction-group4$/ { group = 0 }
      group && $1 == "i64x2.extract_lane" { ++n }
      END { exit !(n > 0) }' "$dir/auto.wat"
  fi
  if [ "$suite" = statistics-loads ]; then
    case "${AS_SIMD_MAP_LOAD_SCHEDULE:-staged-end}" in
      carry|staged-carry)
        awk '/loop .*fused-reduction-group4$/ { group = 1; next }
          /br_if .*fused-reduction-group4$/ { group = 0 }
          group && $1 == "i32.shl" && four { exit 1 }
          { four = $1 == "i32.const" && $2 == 4 }' "$dir/auto.wat"
        ;;
    esac
  fi
  countsInGroups() {
    awk '/loop .*fused-reduction-group4$/ { group = 1; next }
      $1 == "loop" { group = 0 }
      group && $1 == "i32.popcnt" { ++n }
      END { print n+0 }' "$1"
  }
  if [ "$suite" = statistics ]; then
    test "$(countsInGroups "$dir/auto.wat")" -eq 12
    test "$(countsInGroups "$dir/control.wat")" -eq 0
  elif [ "$suite" = statistics-packed ]; then
    test "$(countsInGroups "$dir/auto.wat")" -eq 6
    test "$(countsInGroups "$dir/control.wat")" -eq 12
  elif [ "$suite" = statistics-batch ]; then
    test "$(countsInGroups "$dir/auto.wat")" -eq 2
    test "$(countsInGroups "$dir/control.wat")" -eq 6
    test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction-batch-counts$' "$dir/auto.wat")" -eq 1
  else
    test "$(countsInGroups "$dir/auto.wat")" -eq 2
    test "$(countsInGroups "$dir/control.wat")" -eq 2
    test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction-batch-sums$' "$dir/auto.wat")" -eq 1
    awk '/loop .*fused-reduction-group4$/ { group = 1; next }
      /br_if .*fused-reduction-group4$/ { group = 0 }
      group && /i32x4.extadd_pairwise_i16x8_/ { exit 1 }' "$dir/auto.wat"
  fi
  if { [ "$target" = x64 ] && [ "$suite" = statistics ]; } ||
     { [ "$target" = arm64 ] && { [ "$suite" = statistics-sum ] || [ "$suite" = statistics-loads ]; }; }; then
    (
      unset AS_SIMD_MAP_REDUCTION AS_SIMD_MAP_EXTRA_REDUCTIONS
      if [ "$suite" = statistics-loads ]; then unset AS_SIMD_MAP_REDUCTION_LOADS; fi
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/statistics.ts \
        --config none --enable simd -O3 --use HANDWRITTEN=0 --exportRuntime --transform ./transform \
        -o "$dir/default.wasm"
    )
    if [ "$suite" = statistics-loads ]; then
      selected=control
      if [ "$engine" = wago ] && [ "${AS_SIMD_MAP_LOAD_SCHEDULE:-staged-end}" = staged-end ]; then selected=auto; fi
      if { [ "$engine" != wago ] && [ "${AS_SIMD_MAP_LOAD_CONTROL:-0}" = 0 ]; } || [ "$selected" = auto ]; then
        cmp "$dir/default.wasm" "$dir/$selected.wasm"
      fi
    else
      cmp "$dir/default.wasm" "$dir/auto.wasm"
    fi
  fi
  if cmp -s "$dir/plain.wasm" "$dir/hand.wasm"; then
    echo "The handwritten statistics build must contain the four-vector loop." >&2
    exit 1
  fi
  node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  set --
  case "$suite" in statistics-batch|statistics-sum|statistics-split|statistics-loads|statistics-mixed-counts) set -- --large-groups ;; esac
  node corpora/stream-order/traps.mjs "$@" "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  "$asc" corpora/map-fusion/statistics-live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
  live_counts=1
  live_extrema=0
  if [ "$target" = arm64 ]; then live_counts=pack; fi
  if [ "$suite" = statistics-batch ]; then live_counts=batch; fi
  if [ "$suite" = statistics-sum ]; then live_counts=batch-sum; fi
  if [ "$suite" = statistics-split ]; then live_counts=batch-sum; live_extrema="$split"; fi
  if [ "$suite" = statistics-loads ]; then live_counts=batch-sum; fi
  if [ "$suite" = statistics-mixed-counts ]; then live_counts=batch-sum; fi
  AS_SIMD_MAP_EXTRA_REDUCTIONS="$live_counts" AS_SIMD_MAP_SPLIT_EXTREMA="$live_extrema" \
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/statistics-live.ts \
    --config none --enable simd -O3 --transform ./transform -t "$dir/live-auto.wat" -o "$dir/live-auto.wasm"
  test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction-group4$' "$dir/live-auto.wat")" -eq 6
  if [ "$suite" = statistics-sum ] || [ "$suite" = statistics-split ] || [ "$suite" = statistics-loads ] ||
     [ "$suite" = statistics-mixed-counts ]; then
    test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction-batch-sums$' "$dir/live-auto.wat")" -eq 2
  fi
  awk '/loop .*fused-reduction-group4$/ { group = 1; next }
    $1 == "loop" { group = 0 }
    group && ($1 == "v128.xor" || $1 == "i32.div_u") { exit 1 }' "$dir/live-auto.wat"
  node corpora/stream-order/traps.mjs "$@" "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  exit 0
fi
if [ "$source" = reductions ]; then
  test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction$' "$dir/auto.wat")" -eq 3
  if [ "$suite" = reduction4 ]; then
    test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction-group4$' "$dir/auto.wat")" -eq 3
    (
      unset AS_SIMD_MAP_REDUCTION
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/reductions.ts \
        --config none --enable simd -O3 --use HANDWRITTEN=0 --exportRuntime --transform ./transform \
        -o "$dir/default.wasm"
    )
    cmp "$dir/default.wasm" "$dir/auto.wasm"
  fi
  if cmp -s "$dir/plain.wasm" "$dir/hand.wasm"; then
    echo "The handwritten reduction build must contain the four-vector loop." >&2
    exit 1
  fi
  node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  "$asc" corpora/map-fusion/reduction-live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/reduction-live.ts \
    --config none --enable simd -O3 --transform ./transform -t "$dir/live-auto.wat" -o "$dir/live-auto.wasm"
  test "$(rg -c 'loop \$[^ ]+-as-simd-fused-reduction$' "$dir/live-auto.wat")" -eq 1
  node corpora/check.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  exit 0
fi
test "$(rg -c 'loop \$[^ ]+-as-simd-fused-map$' "$dir/auto.wat")" -eq 3
if [ "$suite" = channel-chain ]; then
  test "$(rg -c 'loop \$[^ ]+-as-simd-fused-map$' "$dir/control.wat")" -eq 3
  if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
    echo 'Byte map composition must change the fused loop.' >&2
    exit 1
  fi
  node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
  "$asc" corpora/map-fusion/channel-chain-live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_MAP_BYTE_PERMUTATIONS="${AS_SIMD_MAP_BYTE_CANDIDATE:-1}" \
    "$asc" corpora/map-fusion/channel-chain-live.ts --config none --enable simd -O3 --transform ./transform \
      -o "$dir/live-auto.wasm" -t "$dir/live-auto.wat"
  rg -q 'loop \$[^ ]+-as-simd-fused-map$' "$dir/live-auto.wat"
  node corpora/check.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  if [ "${AS_SIMD_MAP_CHANNEL_BATCH:-0}" != 0 ]; then
    checkGroup() {
      awk -v vectors="$2" '
        $1 == "loop" { group = $2 ~ /-channel-group4$/; groups += group }
        group && $1 == "v128.store" { ++vec }
        group && $1 == "i64.store" { ++word }
        group && $1 == "br_if" && $2 ~ /-channel-group4$/ { group = 0 }
        END { exit !(groups == 1 && vec == vectors && word == 2 * (4 - vectors)) }
      ' "$1"
    }
    checkGroup "$dir/control.wat" 4
    case "$AS_SIMD_MAP_CHANNEL_BATCH" in
      mixed4) checkGroup "$dir/auto.wat" 2 ;;
      gp4) checkGroup "$dir/auto.wat" 0 ;;
      *) exit 2 ;;
    esac
    exit 0
  fi
  selected=0
  case "$target-$engine" in
    arm64-jsc|arm64-wago|x64-v8|x64-jsc) selected=swizzle ;;
    x64-wago) selected=shuffle ;;
  esac
  candidate=${AS_SIMD_MAP_BYTE_CANDIDATE:-1}
  if [ "$selected" = "$candidate" ] || { [ "$selected" = 0 ] && [ "$candidate" = swizzle ]; }; then
    (
      unset AS_SIMD_MAP_BYTE_PERMUTATIONS
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/channel-chains.ts \
        --config none --enable simd -O3 --use HANDWRITTEN=0 --exportRuntime --transform ./transform \
        -o "$dir/default.wasm"
    )
    expected=auto
    if [ "$selected" = 0 ]; then expected=control; fi
    cmp "$dir/$expected.wasm" "$dir/default.wasm"
  fi
  exit 0
fi
if [ "$suite" = clamp ]; then
  rg -q 'f32x4\.pmin' "$dir/auto.wat"
  node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand4.wasm" "$dir/auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand4.wasm" "$dir/auto.wasm"
  exit 0
fi
if [ "$suite" = chain ]; then
  node corpora/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand4.wasm" "$dir/control.wasm" "$dir/prior.wasm" "$dir/auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand4.wasm" "$dir/control.wasm" "$dir/prior.wasm" "$dir/auto.wasm"
  "$asc" corpora/map-fusion/chain-live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" corpora/map-fusion/chain-live.ts \
    --config none --enable simd -O3 --transform ./transform -o "$dir/live-auto.wasm" -t "$dir/live-auto.wat"
  rg -q 'loop \$[^ ]+-as-simd-fused-map$' "$dir/live-auto.wat"
  node corpora/check.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  node corpora/stream-order/traps.mjs "$dir/live-plain.wasm" "$dir/live-auto.wasm"
  exit 0
fi
"$asc" corpora/map-fusion/hand4.ts --config none --enable simd -O3 --use HANDWRITTEN=0 \
  --exportRuntime -o "$dir/hand4.wasm"
for mode in control auto; do
  unset AS_SIMD_MAP_FUSION
  if [ "$mode" = control ]; then export AS_SIMD_MAP_FUSION=0; fi
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
    "$asc" corpora/map-fusion/live.ts --config none --enable simd -O3 --transform ./transform \
      -o "$dir/live-$mode.wasm" -t "$dir/live-$mode.wat"
done
rg -q 'loop \$[^ ]+-as-simd-fused-map$' "$dir/live-auto.wat"
node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand4.wasm" \
  "$dir/control.wasm" "$dir/auto.wasm"
node corpora/byte-windows/check-native.mjs "$dir/live-control.wasm" "$dir/live-auto.wasm"
