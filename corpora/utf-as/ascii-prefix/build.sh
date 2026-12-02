#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=$PWD
pkg=$(cd "${UTF_AS_DIR:-../utf-as}" && pwd)
stage="$root/build/corpora/installed-utf"
mkdir -p "$stage/node_modules"
ln -sfn "$pkg" "$stage/node_modules/utf-as"
ln -sfn "$root" "$stage/node_modules/as-simd"
cp corpora/utf-as/installed.ts "$stage/index.ts"
cd "$stage"
for mode in control prefix auto resume spaced portable-0 portable-1; do
  prefix=0
  placement=entry
  target=x64
  name=utf-ascii-$mode
  case "$mode" in
    auto) prefix=1 ;;
    resume|spaced) prefix=1; placement=$mode ;;
    portable-*) prefix=${mode#portable-}; target=portable; name=utf-pack-$mode ;;
  esac
  set --
  if [ "$mode" = prefix ]; then set -- --transform "$root/corpora/utf-as/ascii-prefix/inject.mjs"; fi
  AS_SIMD_PACK_PLACEMENT="$placement" AS_SIMD_PACK_PREFIX="$prefix" AS_SIMD_TARGET="$target" AS_SIMD_LOOP_CONSTANTS=1 "$root/node_modules/.bin/asc" index.ts --config none --enable simd --exportRuntime -O3 "$@" --transform as-simd -o "../$name.wasm"
done
node "$root/corpora/utf-as/run.mjs" ../utf-ascii-control.wasm ../utf-ascii-prefix.wasm --verify
for mode in auto prefix resume spaced; do
  node "$root/corpora/utf-as/ascii-prefix/check.mjs" ../utf-ascii-control.wasm "../utf-ascii-$mode.wasm"
done
node "$root/corpora/utf-as/ascii-prefix/check.mjs" ../utf-pack-portable-0.wasm ../utf-pack-portable-1.wasm
(
  unset AS_SIMD_PACK_PLACEMENT AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_PACK_PREFIX AS_SIMD_LOOP_CONSTANTS
  "$root/node_modules/.bin/asc" index.ts --config none --enable simd --exportRuntime -O3 --transform as-simd -o ../utf-pack-drop-in.wasm
  cmp ../utf-pack-drop-in.wasm ../utf-pack-portable-1.wasm
)
