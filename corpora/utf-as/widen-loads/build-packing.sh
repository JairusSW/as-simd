#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=$PWD
utf=$(cd "${UTF_AS_DIR:-../utf-as}" && pwd)
arch=$1
dir=${UTF_PACKING_DIR:-build/utf-packing}
mkdir -p "$dir/node_modules"
ln -sfn "$utf" "$dir/node_modules/utf-as"
ln -sfn "$root" "$dir/node_modules/as-simd"
cp corpora/utf-as/installed.ts "$dir/installed.ts"
cat corpora/utf-as/widen-loads/four-prefix.ts corpora/utf-as/widen-loads/code-points.ts > "$dir/hand.ts"

cd "$dir"
asc="$root/node_modules/.bin/asc"
export AS_SIMD_UTF_CONTINUATION=0
"$asc" installed.ts --config none --enable simd --exportRuntime -O3 -o plain.wasm
for engine in v8 jsc wago; do
  out="$arch-$engine"
  mkdir -p "$out"
  cp plain.wasm "$out/plain.wasm"
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY=0 \
    "$asc" hand.ts --config none --enable simd --exportRuntime -O3 --transform as-simd -o "$out/hand.wasm"
  set -- "$out/plain.wasm" "$out/hand.wasm"
  for profile in fused packed dot hybrid hybrid-dot half words; do
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY="$profile" \
      "$asc" installed.ts --config none --enable simd --exportRuntime -O3 --transform as-simd \
      -o "$out/$profile.wasm"
    if cmp -s plain.wasm "$out/$profile.wasm" ||
       { [ "$profile" != "fused" ] && cmp -s "$out/fused.wasm" "$out/$profile.wasm"; }; then
      echo "Missing supplementary packing profile $arch/$engine/$profile" >&2
      exit 1
    fi
    set -- "$@" "$out/$profile.wasm"
  done
  node "$root/corpora/utf-as/widen-loads/check-four.mjs" "$@"
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_UTF_SUPPLEMENTARY AS_SIMD_UTF_SUPPLEMENTARY_GROUP
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" installed.ts --config none \
        --enable simd --exportRuntime -O3 --transform as-simd -o "$out/default.bin"
    )
    selected=hybrid-dot
    group=
    case "$engine" in
      v8) group=pair-interleave ;;
      wago) selected=dot; group=pair ;;
    esac
    if [ -n "$group" ]; then
      packing=$selected
      selected=$packing-$group
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY="$packing" AS_SIMD_UTF_SUPPLEMENTARY_GROUP="$group" \
        "$asc" installed.ts --config none --enable simd --exportRuntime -O3 --transform as-simd -o "$out/$selected.wasm"
      node "$root/corpora/utf-as/widen-loads/check-four.mjs" "$out/plain.wasm" "$out/$selected.wasm"
    fi
    cmp "$out/$selected.wasm" "$out/default.bin"
  fi
done
