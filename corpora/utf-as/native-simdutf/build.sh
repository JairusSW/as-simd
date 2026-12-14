#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=$PWD
out="$root/build/utf-as-v-simdutf"
native="$out/upstream"
utf=$(cd "${UTF_AS_DIR:-../utf-as}" && pwd)
include=${NODE_INCLUDE_DIR:-$(dirname "$(command -v node)")/../include/node}
mode=${1:-native}
case "$mode" in
  native) engines="v8 jsc" ;;
  --wago) engines=wago ;;
  *) exit 2 ;;
esac
case "$(uname -sm)" in
  "Darwin arm64") target=arm64; set -- -bundle -undefined dynamic_lookup ;;
  # Linux Node can export its own simdutf symbols with a different C++ ABI.
  "Linux x86_64") target=x64; set -- -shared -fPIC -fvisibility=hidden -Wl,-Bsymbolic ;;
  *) echo "Unsupported host for native simdutf comparison" >&2; exit 1 ;;
esac
revision=9392cd2a86fbf5639facf778f0da6888b19cb90b
test "$(git -C "$utf" rev-parse HEAD)" = ed2a0b277ac90850c644b6d5f99c4f6c139a0345
mkdir -p "$out/node_modules"
ln -sfn "$utf" "$out/node_modules/utf-as"
ln -sfn "$root" "$out/node_modules/as-simd"
cp corpora/utf-as/native-simdutf/batch.ts "$out/batch.ts"
cp corpora/utf-as/native-simdutf/batch-swar.ts "$out/batch-swar.ts"
if [ "$mode" = native ]; then
  if [ ! -d "$native/.git" ]; then
    git clone --depth 1 --branch v9.5.1 https://github.com/simdutf/simdutf.git "$native"
  fi
  test "$(git -C "$native" rev-parse HEAD)" = "$revision"
  c++ -std=c++17 -O3 "$@" -I"$include" \
    -I"$native/include" -I"$native/src" "$native/src/simdutf.cpp" \
    corpora/utf-as/native-simdutf/addon.cpp -o "$out/simdutf.node"
fi
cd "$out"
asc="$root/node_modules/.bin/asc"
if [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = full-masks ]; then
  cp "$root/corpora/utf-as/native-simdutf/full-mask-entry.ts" .
  "$asc" full-mask-entry.ts --config none -O3 --enable simd --exportRuntime -o full-mask-stock.wasm
  for engine in $engines; do
    for mask in 0 1; do
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_FULL_MASKS="$mask" \
        "$asc" full-mask-entry.ts --config none -O3 --enable simd --exportRuntime --transform as-simd \
        -o "full-mask-$mask-$engine.wasm"
    done
    if cmp -s "full-mask-0-$engine.wasm" "full-mask-1-$engine.wasm"; then
      echo "Expected full mask reduction to change the $target/$engine encoder" >&2
      exit 1
    fi
    if [ "$target/$engine" = arm64/wago ]; then
      env -u AS_SIMD_FULL_MASKS AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
        "$asc" full-mask-entry.ts --config none -O3 --enable simd --exportRuntime --transform as-simd \
        -o full-mask-default-wago.wasm
      cmp full-mask-1-wago.wasm full-mask-default-wago.wasm
    fi
  done
  exit 0
fi
"$asc" batch.ts --config none -O3 --enable simd --exportRuntime -o stock.wasm
for engine in $engines; do
  leading=""
  case "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" in
    encode-entry-split) leading="default entry entry-split entry-mixed" ;;
    encode-entry-wrap) leading="default entry-mixed entry-wrap" ;;
    encode-entry-resume) leading="default entry-wrap entry-resume" ;;
    encode-entry-resume-call) leading="default entry-resume entry-resume-call" ;;
    encode-entry-sampled) leading="default entry-resume entry-sampled" ;;
  esac
  if [ -n "$leading" ]; then
    for pack in $leading; do
      (
        unset AS_SIMD_UTF_ENCODE_SUPPLEMENTARY
        if [ "$pack" != default ]; then
          export AS_SIMD_UTF_ENCODE_SUPPLEMENTARY="$pack"
        elif [ "$engine" = v8 ] && [ "$target" = arm64 ]; then
          # Rebuild the exact control used by each archived comparison.
          case "$AS_SIMD_UTF_NATIVE_CANDIDATES" in
            encode-entry-resume*|encode-entry-sampled) export AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=entry-wrap ;;
            *) export AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=0 ;;
          esac
        fi
        AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" batch.ts --config none -O3 --enable simd \
          --exportRuntime --transform as-simd -o "leading-$pack-$engine.wasm"
      )
    done
    if [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = encode-entry-sampled ] &&
        [ "$engine" = v8 ] && [ "$target" = arm64 ]; then
      (
        unset AS_SIMD_UTF_ENCODE_SUPPLEMENTARY
        AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" batch.ts --config none -O3 --enable simd \
          --exportRuntime --transform as-simd -o "leading-shipping-$engine.wasm"
      )
      cmp "leading-entry-sampled-$engine.wasm" "leading-shipping-$engine.wasm"
    fi
    continue
  fi
  if [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = encode-hybrid ]; then
    for pack in 0 1 direct hybrid hybrid-mul; do
      name="encode-$pack"
      if [ "$pack" = 0 ]; then name=optimized; fi
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_ENCODE_SUPPLEMENTARY="$pack" \
        AS_SIMD_HALFWORD_FIELDS=0 "$asc" batch.ts --config none -O3 --enable simd \
        --exportRuntime --transform as-simd -o "$name-$engine.wasm"
    done
    ! cmp -s "encode-direct-$engine.wasm" "encode-hybrid-$engine.wasm"
    ! cmp -s "encode-hybrid-$engine.wasm" "encode-hybrid-mul-$engine.wasm"
    continue
  fi
  if [ "$mode" = --wago ]; then
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY=0 \
      AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=0 "$asc" batch.ts --config none -O3 --enable simd \
      --exportRuntime --transform as-simd -o "default-$engine.wasm"
  else
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" batch.ts --config none -O3 --enable simd \
      --exportRuntime --transform as-simd -o "default-$engine.wasm"
  fi
  if [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = scalar ]; then
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SWAR_TRANSCODE=0 "$asc" \
      batch-swar.ts --config none -O3 --disable simd --exportRuntime --transform as-simd -o "scalar-control-$engine.wasm"
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SWAR_TRANSCODE=1 "$asc" \
      batch-swar.ts --config none -O3 --disable simd --exportRuntime --transform as-simd -o "scalar-packed-$engine.wasm"
    if cmp -s "scalar-control-$engine.wasm" "scalar-packed-$engine.wasm"; then
      echo "Expected the $target/$engine packed SWAR specialization to change the module" >&2
      exit 1
    fi
    continue
  elif [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = groups ] || [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = group-split ]; then
    decode=dot
    if [ "$engine" = v8 ] || { [ "$target" = arm64 ] && [ "$engine" = jsc ]; }; then decode=hybrid-dot; fi
    groups="single pair"
    if [ "$AS_SIMD_UTF_NATIVE_CANDIDATES" = group-split ]; then groups="$groups pair-mixed pair-interleave"; fi
    for group in $groups; do
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY="$decode" \
        AS_SIMD_UTF_SUPPLEMENTARY_GROUP="$group" AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=0 "$asc" \
        batch.ts --config none -O3 --enable simd --exportRuntime --transform as-simd \
        -o "group-$group-$engine.wasm"
    done
    if cmp -s "group-single-$engine.wasm" "group-pair-$engine.wasm"; then
      echo "Expected $target/$engine paired windows to change the decoder" >&2
      exit 1
    fi
  elif [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = gates ]; then
    decode=dot
    if [ "$engine" = v8 ]; then decode=hybrid-dot; fi
    for gate in mask entry probe; do
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY="$decode" \
        AS_SIMD_UTF_SUPPLEMENTARY_GATE="$gate" AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=0 "$asc" \
        batch.ts --config none -O3 --enable simd --exportRuntime --transform as-simd \
        -o "gate-$gate-$engine.wasm"
      if cmp -s "default-$engine.wasm" "gate-$gate-$engine.wasm"; then
        echo "Expected the $target/$engine $gate gate to change the default module" >&2
        exit 1
      fi
    done
    if [ "$target" = x64 ] && [ "$engine" = wago ]; then
      (
        unset AS_SIMD_UTF_SUPPLEMENTARY AS_SIMD_UTF_SUPPLEMENTARY_GATE AS_SIMD_UTF_SUPPLEMENTARY_GROUP
        unset AS_SIMD_UTF_ENCODE_SUPPLEMENTARY
        AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" "$asc" batch.ts --config none -O3 --enable simd \
          --exportRuntime --transform as-simd -o "shipping-gate-$engine.wasm"
      )
      cmp "gate-mask-$engine.wasm" "shipping-gate-$engine.wasm"
    fi
  elif [ "$mode" = --wago ] || [ "${AS_SIMD_UTF_NATIVE_CANDIDATES:-0}" = 1 ]; then
    decode=dot
    if [ "$engine" = v8 ]; then decode=hybrid-dot; fi
    for encode in 1 entry; do
      candidate="supplementary-$encode-$engine.wasm"
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY="$decode" AS_SIMD_HALFWORD_FIELDS=0 \
        AS_SIMD_UTF_ENCODE_SUPPLEMENTARY="$encode" "$asc" batch.ts --config none -O3 --enable simd \
        --exportRuntime --transform as-simd -o "$candidate"
      if cmp -s "default-$engine.wasm" "$candidate"; then
        echo "Expected $target/$engine candidate $encode to change the default module" >&2
        exit 1
      fi
    done
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF_SUPPLEMENTARY="$decode" \
      AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=1 AS_SIMD_HALFWORD_FIELDS=1 "$asc" \
      batch.ts --config none -O3 --enable simd --exportRuntime --transform as-simd \
      -o "supplementary-fields-$engine.wasm"
    if cmp -s "supplementary-1-$engine.wasm" "supplementary-fields-$engine.wasm"; then
      echo "Expected $target/$engine halfword fusion to change the supplementary module" >&2
      exit 1
    fi
  fi
  if [ "$target" != arm64 ] || [ "$mode" = --wago ]; then continue; fi
  AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=0 AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" "$asc" batch.ts --config none -O3 --enable simd \
    --exportRuntime --transform as-simd -o "optimized-$engine.wasm"
  if cmp -s stock.wasm "optimized-$engine.wasm"; then
    echo "Expected the ARM64 $engine transform to change the stock module" >&2
    exit 1
  fi
  for pack in 1 direct entry; do
    AS_SIMD_UTF_ENCODE_SUPPLEMENTARY="$pack" AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
      "$asc" batch.ts --config none -O3 --enable simd --exportRuntime --transform as-simd -o "encode-$pack-$engine.wasm"
    if cmp -s "encode-$pack-$engine.wasm" "optimized-$engine.wasm"; then
      echo "Expected the $pack packing to change the $engine encoder" >&2
      exit 1
    fi
  done
done
