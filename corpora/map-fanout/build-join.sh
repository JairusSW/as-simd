#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${AS_SIMD_FANOUT_MODULES:-build/map-join}
profile=${AS_SIMD_FORWARD_JOIN_PROFILE:-experimental}
asc=node_modules/.bin/asc
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for variant in plain control hand4 interleaved default; do
    hand=0
    join=0
    forward=grouped
    set -- --transform ./transform
    case "$variant" in
      plain) set -- ;;
      hand4) hand=1; set -- ;;
      interleaved) join=1; forward=1 ;;
      default) join=1 ;;
    esac
    (
      export AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_FORWARD="$forward"
      export AS_SIMD_MAP_FORWARD_JOIN="$join" AS_SIMD_MAP_FORWARD_ALIASES=0
      if [ "$profile" = staged ]; then
        case "$variant" in
          control) export AS_SIMD_MAP_FORWARD_JOIN=1 ;;
          default) export AS_SIMD_MAP_FORWARD=staged ;;
        esac
      fi
      if [ "$profile" = selected ] || [ "$profile" = arm-join ]; then
        case "$variant" in
          control|default) unset AS_SIMD_MAP_FORWARD AS_SIMD_MAP_FORWARD_ALIASES ;;
        esac
        if [ "$variant" = default ] && [ "$profile" = selected ]; then unset AS_SIMD_MAP_FORWARD_JOIN; fi
      fi
      "$asc" corpora/map-fanout/join.ts --config none --enable simd -O3 --exportRuntime \
        --use "HAND=$hand" "$@" -o "$dir/$variant.wasm" --textFile "$dir/$variant.wat"
      if [ "$profile" = arm-join ] && [ "$variant" = default ]; then
        unset AS_SIMD_MAP_FORWARD_JOIN
        "$asc" corpora/map-fanout/join.ts --config none --enable simd -O3 --exportRuntime \
          --use "HAND=$hand" "$@" -o "$dir/selected.wasm"
        cmp "$dir/default.wasm" "$dir/selected.wasm"
      fi
    )
  done
  for variant in control interleaved default; do
    expected=12
    if [ "$variant" = control ]; then
      if [ "$profile" = selected ] || [ "$profile" = arm-join ]; then continue; fi
      if [ "$profile" != staged ]; then expected=8; fi
    fi
    staged=0
    if [ "$profile" = staged ] && [ "$variant" = default ]; then staged=1; fi
    if ! awk -v expected="$expected" -v staged="$staged" '
      /loop .*as-simd-outputs-group$/ { active = 1; loads = 0; stores = 0 }
      active && /v128.load/ { loads++ }
      active && /v128.store/ {
        if (staged && !stores && loads != 4) bad = 1
        stores++
      }
      /br_if .*as-simd-outputs-group$/ {
        if (loads != 8 || stores != expected) bad = 1
        active = 0
        groups++
      }
      END { exit bad || groups != 2 }
    ' "$dir/$variant.wat"; then
      echo "Unexpected SIMD load or store count in $target $variant" >&2
      exit 1
    fi
  done
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir/hand4.wasm" "$dir/control.wasm" \
    "$dir/interleaved.wasm" "$dir/default.wasm"
  if [ "$profile" = staged ]; then
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_FORWARD=staged \
      AS_SIMD_MAP_FORWARD_JOIN=1 AS_SIMD_MAP_FORWARD_ALIASES=1 \
      "$asc" corpora/map-fanout/join.ts --config none --enable simd -O3 --exportRuntime \
        --use HAND=0 --transform ./transform -o "$dir/staged-aliases.wasm"
    node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir/staged-aliases.wasm"
  fi
done
