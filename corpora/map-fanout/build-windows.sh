#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?set architecture}
suite=${2:-map-forward-windows}
root=build/$suite
case "$suite" in
  map-forward-windows) profiles="plain hand register1 register2 register4 register8 memory4" ;;
  map-forward-windows-tuned) profiles="plain control hand8 memory8 selected default" ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  dir="$root/$arch/$engine"
  mkdir -p "$dir"
  for profile in $profiles; do
    hand=0
    schedule=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) hand=1; set -- ;;
      hand8) hand=2; set -- ;;
      selected) schedule=register8-large ;;
      memory8) schedule=memory8-large ;;
      register*|memory*) schedule=$profile ;;
    esac
    (
      unset AS_SIMD_MAP_FORWARD_WINDOW
      if [ "$profile" != default ]; then export AS_SIMD_MAP_FORWARD_WINDOW="$schedule"; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        corpora/map-fanout/forward-windows.ts --config none --enable simd --exportRuntime --use "HAND=$hand" \
        -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    )
    wasm-tools validate "$dir/$profile.wasm"
    case "$profile" in
      register*|memory*|selected)
        test "$(rg -c 'loop .*as-simd-forward-window-1' "$dir/$profile.wat" || true)" = 3 ;;
    esac
  done
  if [ "$arch" = arm64 ] && [ "$suite" = map-forward-windows-tuned ]; then
    cmp "$dir/selected.wasm" "$dir/default.wasm"
  fi
  set --
  for profile in $profiles; do set -- "$@" "$dir/$profile.wasm"; done
  node corpora/map-fanout/check.mjs "$@"
done
