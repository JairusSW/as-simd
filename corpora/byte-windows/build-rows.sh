#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
asc=node_modules/.bin/asc
fixture=corpora/byte-windows
suite=${AS_SIMD_ROWS_SUITE:-rows}
case "$suite" in
  rows) source=rows.ts; output=build/row-windows; modes="rows-roll2 rows-roll4 rows-roll8 rows-pairs4"; check=--rows ;;
  rows-wide) source=rectangular.ts; output=build/rectangular-windows; modes="rows-tree2 rows-tree4 rows-tree-load4"; check=--rows-wide ;;
  rows-gradient) source=gradient.ts; output=build/gradient-windows; modes="rows-gradient2 rows-gradient4 rows-gradient8 rows-gradient-stream4 rows-gradient-stream8"; check=--rows ;;
  rows-gradient-horizontal) source=horizontal-gradient.ts; output=build/horizontal-gradient; modes="horizontal-gradient2 horizontal-gradient4 horizontal-gradient8"; check=--wide ;;
  rows-gradient-horizontal-wide) source=wide-gradient.ts; output=build/wide-gradient; modes="horizontal-gradient-tree4"; check=--wide ;;
  rows-gradient-rectangular) source=rectangular-gradient.ts; output=build/rectangular-gradient; modes="rows-gradient-tree4"; check=--rows-wide ;;
  *) exit 2 ;;
esac
if [ "$suite" = rows-wide ]; then
  case "${AS_SIMD_ROWS_PROFILE:-}" in
    single) modes=rows-tree1 ;;
    loop) modes="rows-tree1 rows-tree1-chain rows-tree1-top rows-tree1-chain-top" ;;
    index) modes="rows-tree1-chain rows-tree1-chain-index rows-tree4 rows-tree4-index" ;;
  esac
fi
if [ "$suite" = rows-gradient-horizontal ] && [ "${AS_SIMD_ROWS_PROFILE:-}" = loads ]; then
  modes="horizontal-gradient4 horizontal-gradient-load4 horizontal-gradient-load8 horizontal-gradient-preload4"
fi
out=${AS_SIMD_ROWS_DIR:-$output}
mkdir -p "$out"
for target in "$@"; do
  arch=${target%-*}
  engine=${target#*-}
  dir="$out/$target"
  mkdir -p "$dir"
  profiles="plain hand current $modes"
  default=
  defaultMinimum=64
  case "$target" in
    arm64-v8|arm64-jsc|x64-v8|x64-jsc|x64-wago) default=rows-roll4 ;;
    arm64-wago) default=rows-roll2 ;;
  esac
  if [ "$suite" = rows-wide ]; then
    case "${AS_SIMD_ROWS_PROFILE:-}" in
      single|loop|index) default= ;;
      *)
        if { [ "$arch" = arm64 ] && [ -n "$default" ]; } || [ "$target" = x64-v8 ] || [ "$target" = x64-jsc ]; then
          default=rows-tree4
          if [ "$target" = arm64-wago ]; then default=rows-tree4-index; fi
        else
          default=
        fi ;;
    esac
  fi
  if [ "$suite" = rows-gradient ]; then
    if [ "$engine" = wago ]; then default=rows-gradient2; else default=; fi
  fi
  if [ "$suite" = rows-gradient-horizontal ]; then
    case "$target" in
      arm64-v8) default=horizontal-gradient-preload4 ;;
      arm64-wago) default=horizontal-gradient4 ;;
      *) default= ;;
    esac
  fi
  if [ "$suite" = rows-gradient-horizontal-wide ] || [ "$suite" = rows-gradient-rectangular ]; then default=; fi
  if [ "$suite" = rows-gradient-rectangular ]; then
    default=rows-gradient-tree4
    defaultMinimum=4096
  fi
  if [ -n "$default" ]; then profiles="$profiles default"; fi
  for profile in $profiles; do
    set --
    hand=0
    mode=$profile
    case "$profile" in
      hand) hand=1 ;;
      current) set -- --transform ./transform; mode=0 ;;
      default) set -- --transform ./transform; mode= ;;
      rows-*|horizontal-gradient*) set -- --transform ./transform ;;
    esac
    case "$suite" in rows-gradient*) set -- "$@" --use LOW_EXTRA=0 ;; esac
    (
      if [ -n "$mode" ]; then
        export AS_SIMD_NATIVE_WINDOWS="$mode"
      else
        unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$fixture/$source" --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" \
        "$@" -o "$dir/$profile.wasm" --textFile "$dir/$profile.wat"
    )
    if [ "${profile#rows-}" != "$profile" ] || [ "${profile#horizontal-gradient}" != "$profile" ]; then
      case "$profile" in
        horizontal-gradient-tree4|rows-gradient-tree4) [ "$(rg --count --include-zero 'loop .*as-simd-native-windows' "$dir/$profile.wat")" -eq 4 ] ;;
        horizontal-gradient-*load*) [ "$(rg --count --include-zero 'loop .*as-simd-native-windows' "$dir/$profile.wat")" -eq 3 ] ;;
        *) [ "$(rg --count --include-zero 'i8x16.shuffle' "$dir/$profile.wat")" -ge 6 ] ;;
      esac
      if cmp -s "$dir/$profile.wasm" "$dir/current.wasm"; then
        echo "$profile did not change $target" >&2
        exit 1
      fi
    fi
  done
  if [ -n "$default" ]; then
    set --
    case "$suite" in rows-gradient*) set -- --use LOW_EXTRA=0 ;; esac
    if [ "$suite" = rows-gradient-rectangular ] && [ "$target" = x64-wago ]; then
      # The AMD64 Wago profile only selects this schedule for up to three rows.
      awk '
        /^ \(func / { kernel = $2 }
        /loop .*as-simd-native-windows/ {
          if (kernel ~ /\/gradient(Signed7x3|Depth5x3|RGBA5x3)$/) scheduled[kernel]++;
          else wrong++;
        }
        END { for (name in scheduled) if (scheduled[name] == 1) exact++;
          exit !(exact == 3 && wrong == 0) }
      ' "$dir/default.wat"
    else
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_WINDOWS="$default" \
        AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS="$defaultMinimum" "$asc" "$fixture/$source" --config none --enable simd -O3 \
        --exportRuntime --use HAND=0 --transform ./transform "$@" -o "$dir/checked-default.wasm"
      cmp "$dir/default.wasm" "$dir/checked-default.wasm"
    fi
    node "$fixture/check-native.mjs" "$check" "$dir/plain.wasm" "$dir/default.wasm"
    if [ "$suite" = rows-gradient-rectangular ]; then
      node "$fixture/check-native.mjs" "$check" --large "$dir/plain.wasm" "$dir/default.wasm"
    fi
  fi
  if { [ "$suite" = rows-gradient ] || [ "$suite" = rows-gradient-horizontal ]; } && [ "$target" = arm64-v8 ]; then
    case "$suite" in
      rows-gradient) candidate=rows-gradient4 ;;
      rows-gradient-horizontal)
        candidate=horizontal-gradient4
        if [ "${AS_SIMD_ROWS_PROFILE:-}" = loads ]; then candidate=horizontal-gradient-preload4; fi
        ;;
    esac
    for mode in 0 "$candidate"; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_WINDOWS="$mode" \
        "$asc" "$fixture/$source" --config none --enable simd -O3 --exportRuntime \
        --use HAND=0 --use LOW_EXTRA=1 --transform ./transform -o "$dir/different-window-$mode.wasm"
    done
    cmp "$dir/different-window-0.wasm" "$dir/different-window-$candidate.wasm"
  fi
  if [ "$suite" = rows-gradient-horizontal ] && [ "${AS_SIMD_ROWS_PROFILE:-}" = loads ] && [ "$target" = arm64-v8 ]; then
    set --
    for mode in 0 horizontal-gradient-load4 horizontal-gradient-load8 horizontal-gradient-preload4; do
      file="$dir/live-$mode"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_WINDOWS="$mode" \
        "$asc" "$fixture/horizontal-gradient-live.ts" --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$file.wasm" --textFile "$file.wat"
      if [ "$mode" != 0 ]; then rg -q 'loop .*as-simd-native-windows' "$file.wat"; fi
      set -- "$@" "$file.wasm"
    done
    node "$fixture/check-native.mjs" "$@"
  fi
  set -- "$dir/plain.wasm" "$dir/hand.wasm" "$dir/current.wasm"
  for mode in $modes; do set -- "$@" "$dir/$mode.wasm"; done
  node "$fixture/check-native.mjs" "$check" "$@"
  if [ "$suite" = rows-gradient-horizontal-wide ] || [ "$suite" = rows-gradient-rectangular ]; then
    node "$fixture/check-native.mjs" "$check" --large "$@"
  fi
done
