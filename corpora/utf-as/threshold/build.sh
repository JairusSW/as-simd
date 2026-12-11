#!/bin/sh
set -eu
export AS_SIMD_BYTE_LANE_SHIFTS=0
cd "$(dirname "$0")/../../.."
root=$PWD
arch=${1:-x64}
stage="$root/build/corpora/utf-threshold"
pkg="$stage/node_modules/utf-as"
source=$(cd "${UTF_AS_DIR:-../utf-as}" && pwd)
revision=ed2a0b277ac90850c644b6d5f99c4f6c139a0345
mkdir -p "$pkg" "$stage/$arch"
git -C "$source" archive "$revision" assembly | tar -x -C "$pkg"
ln -sfn "$root" "$stage/node_modules/as-simd"
cp corpora/utf-as/installed.ts "$stage/index.ts"
cp "$pkg/assembly/utf/utf8.ts" "$stage/utf8-original.ts"
cd "$stage"
asc="$root/node_modules/.bin/asc"
for mode in plain 0 share sign both hand hand-auto; do
  set --
  share=0
  sign=0
  case "$mode" in plain|hand) ;; *) set -- --transform as-simd;; esac
  case "$mode" in
    share) share=1;;
    sign) sign=1;;
    both) share=1; sign=1;;
    hand)
      node "$root/corpora/utf-as/threshold/hand.mjs" "$pkg/assembly/utf/utf8.ts";;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_SHARE_BYTE_THRESHOLD="$share" AS_SIMD_FAST_SIGN_TESTS="$sign" "$asc" index.ts \
    --config none --enable simd --exportRuntime -O3 "$@" \
    -t "$arch/$mode.wat" -o "$arch/$mode.wasm"
done
cp "$stage/utf8-original.ts" "$pkg/assembly/utf/utf8.ts"
set -- "$arch/plain.wasm" "$arch/0.wasm" "$arch/share.wasm" "$arch/sign.wasm" "$arch/both.wasm" "$arch/hand.wasm" "$arch/hand-auto.wasm"
node "$root/corpora/utf-as/run.mjs" "$@" --verify
node "$root/corpora/utf-as/threshold/check.mjs" "$@"
