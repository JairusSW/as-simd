#!/bin/sh
set -eu

fixture=${1:?path to the generated conversion fixture}
script_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

archive="$work/SoftFloat-3e.zip"
curl -fLsS --retry 3 https://www.jhauser.us/arithmetic/SoftFloat-3e.zip -o "$archive"
printf '%s  %s\n' 21130ce885d35c1fe73fc1e1bf2244178167e05c6747cad5f450cc991714c746 "$archive" | shasum -a 256 -c
unzip -q "$archive" -d "$work"
release="$work/SoftFloat-3e"
src="$release/source"
specialization="$src/8086-SSE"
"${CC:-cc}" -std=c99 -O2 -DSOFTFLOAT_FAST_INT64 -DINLINE_LEVEL=5 \
  -I"$release/build/Linux-x86_64-GCC" -I"$src/include" -I"$specialization" \
  "$script_dir/softfloat-f16.c" \
  "$src/f16_to_f32.c" "$src/f32_to_f16.c" "$src/f64_to_f16.c" \
  "$src/s_normSubnormalF16Sig.c" "$src/s_roundPackToF16.c" "$src/softfloat_state.c" \
  "$specialization/s_f16UIToCommonNaN.c" "$specialization/s_f32UIToCommonNaN.c" \
  "$specialization/s_f64UIToCommonNaN.c" "$specialization/s_commonNaNToF16UI.c" \
  "$specialization/s_commonNaNToF32UI.c" "$specialization/softfloat_raiseFlags.c" \
  -o "$work/softfloat-f16"
node "$script_dir/check-softfloat-f16.mjs" "$work/softfloat-f16" "$fixture"
