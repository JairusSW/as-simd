# Packed nibble lookups

The AssemblyScript sources use ordinary `i8x16.swizzle` with literal tables.
The SIMD-free transform specializes nibble population counts and increasing
ramps, such as an ASCII hex-digit table. Other tables use a polynomial in
the four index bits. The transform chooses between XOR and addition after
proving that packed addition cannot carry between bytes. High-nibble
classification can read bitplanes directly from the original input.
Out-of-range indices produce zero, including those with bit 7 set.

The corpus covers ASCII hex digits, UTF-8 candidate sequence widths, nibble
population counts, and a signed-byte palette. The independent oracle checks
every possible index in every lane, unaligned and in-place buffers, the
bytes written before a later source trap, and a destination that is eight
bytes short. A separate case checks that a caller can still read the table's
scratch value after a trap. The SIMD-free modules are validated with both
SIMD features disabled.

```sh
npm run build:transform
sh corpora/nibble-lookup/build.sh arm64
root=build/nibble-lookup
node corpora/nibble-lookup/input.mjs "$root/input.bin"
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner" corpora/stream-order/wago.go
export AS_SIMD_BITWISE_SUITE=packed-nibble-lookup AS_SIMD_BITWISE_MODULES="$root"
python3 ~/benchmark-lock.py --wait --planned-minutes 2 --owner 'as-simd: ARM64 packed nibble lookup' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh arm64 "$root/input.bin" "$root/results" \
    "$root/wago-runner/wago" 65536 1048576
node corpora/bitmap/report-bitwise-groups.mjs arm64 "$root/input.bin" "$root/results" 65536 1048576
```

`control.wasm` uses `AS_SIMD_WORD_NIBBLE_LOOKUP=0` to isolate the new
pass. `polyfill.wasm` uses `AS_SIMD_OPTIMIZE=0` for the direct polyfill.
`hand.wasm` uses explicitly packed GP code. `plain.wasm` uses native SIMD
without the transform. Pass `x64` to the build script for the AMD64 profile.
