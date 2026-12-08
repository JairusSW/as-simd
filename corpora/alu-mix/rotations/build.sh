#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$1
engine=$2
out=build/rotate-chains/$arch-$engine
src=corpora/alu-mix/rotations
mkdir -p "$out"
export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
for mode in plain control mixed gp hand auto; do
  entry=index
  set --
  case "$mode" in
    control|mixed|gp|auto) set -- --transform ./transform;;
    hand) entry=hand;;
  esac
  if [ "$engine" = wago ]; then set -- "$@" --exportRuntime; fi
  if [ "$mode" = auto ]; then
    unset AS_SIMD_MIXED_ROTATES
  else
    export AS_SIMD_MIXED_ROTATES="$mode"
  fi
  node_modules/.bin/asc "$src/$entry.ts" --config none --enable simd -O3 "$@" -o "$out/$mode.wasm"
done
node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/mixed.wasm" "$out/gp.wasm" "$out/hand.wasm" "$out/auto.wasm"
node corpora/alu-mix/check-stores.mjs "$out/plain.wasm" "$out/control.wasm" "$out/mixed.wasm" "$out/gp.wasm" "$out/auto.wasm"
if cmp -s "$out/mixed.wasm" "$out/control.wasm" || cmp -s "$out/gp.wasm" "$out/mixed.wasm"; then
  echo 'Rotate schedule did not change the measured module.' >&2
  exit 1
fi
