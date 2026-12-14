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

## M4 Max results

At 1 MiB, each cell shows optimized SIMD-free throughput in MiB/s and the
speedup over the previous SIMD-free transform. The timings use both module
orders with nine samples per order. The host was on AC with background
virtualization and desktop activity.

| Lookup | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Hex digits | 19,285 · 11.74× | 20,259 · 11.18× | 13,099 · 19.09× |
| UTF-8 candidate widths | 11,233 · 82.96× | 11,857 · 73.49× | 6,774 · 69.23× |
| Nibble population counts | 18,575 · 10.96× | 19,487 · 10.73× | 10,974 · 15.55× |
| Palette indices | 3,315 · 3.68× | 3,188 · 3.39× | 2,457 · 4.26× |

Hex digits and nibble population counts were within 2% of handwritten GP
in their direct pairs. Palette selection beat the handwritten GP loop by
3.17–5.05×. UTF-8 candidate widths reached 70–91% of handwritten GP speed.
Native SIMD was fastest for all four at 1 MiB. On Wago, for example, hex
digits reached 25,908 MiB/s with native SIMD, 79 MiB/s with the direct
polyfill, and 13,099 MiB/s with the new SIMD-free transform.
[Raw samples and host snapshots](results/arm64/samples.tar.gz),
[Verified summary](results/arm64/summary.jsonl),
[Input and Wasm hashes](results/arm64/sha256.txt).

## Reproduce

```sh
npm run build:transform
export AS_SIMD_NIBBLE_MODULES=build/nibble-lookup-final
sh corpora/nibble-lookup/build.sh arm64
root="$AS_SIMD_NIBBLE_MODULES"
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

## SIMD-free Hamming distance

The SIMD-free transform also recognizes adjacent, private popcount-table
lookups that count the low and high nibbles of the same input. It folds
their sum to one packed byte-popcount operation. In the Hamming-distance
fixture the bitwise combination of the original input loads stays packed
through the store. The Wago-targeted ARM64 loop drops all ten allocation
or swizzle call sites. `AS_SIMD_WORD_NIBBLE_POPCOUNT=0` isolates the fusion.

The same build checks the direct `i8x16.popcnt` spelling. The transform
keeps the packed byte counts in locals when it proves the fallback
scratch state is private. In the AMD64 V8 profile this removes eight
scratch-global accesses per 16-byte iteration of the Hamming loop.

```sh
npm run build:transform
sh corpora/nibble-lookup/build-distance.sh arm64
```

The build checks that the output contains no SIMD instructions, that the
fused byte-distance loop contains no allocation or swizzle calls, and
that its result matches an independent oracle with shifted overlap and
short source and destination spans. Use `AS_SIMD_NIBBLE_ENGINES=v8` for a
single profile or pass `x64` for an AMD64-targeted build.

## Native SIMD Hamming distance

The native corpus also computes per-byte Hamming distance between two
buffers. The source counts low and high nibbles using two `i8x16.swizzle`
operations and adds the results. The optimizer recognizes when both
nibbles come from one captured vector and emits `i8x16.popcnt`. The build
checks the emitted opcodes, every input byte, overlap, and trap behavior.
The handwritten version starts with `i8x16.popcnt` directly.

`AS_SIMD_NATIVE_NIBBLE_LOOKUP=0` disables the rewrite. The experimental
`all` mode also tries standalone nibble lookups as population counts and
arithmetic ramps, where it can prove all indices are in range.

On the M4 Max, the automatic Hamming-distance loop reached these rates in
the direct plain-SIMD comparison. Rates are MiB/s of input at 1 MiB.

| Engine | Plain SIMD | Automatic SIMD | Speedup at 1 MiB | Speedup at 64 KiB |
| --- | ---: | ---: | ---: | ---: |
| V8 | 14,912 | 36,103 | 2.42× | 3.15× |
| JavaScriptCore | 29,331 | 35,577 | 1.21× | 2.33× |
| Wago | 17,638 | 29,450 | 1.67× | 1.59× |

At 1 MiB, the generated loop matched handwritten SIMD within 3% on V8 and
JavaScriptCore and exceeded it by 24% on Wago. It gained 2.28×, 1.02×,
and 1.18× over the previous transform on those engines, respectively.
The standalone arithmetic mode lost 6–17% on hex digits at 1 MiB and stays
opt-in. Measurements use both module orders. The host was on AC with
background virtualization and desktop activity.
[Raw samples and host snapshots](results/native-arm64/samples.tar.gz),
[Verified summary](results/native-arm64/summary.jsonl),
[Input and Wasm hashes](results/native-arm64/sha256.txt).

```sh
npm run build:transform
root=build/native-nibble-lookup
sh corpora/nibble-lookup/build-native.sh arm64
node corpora/nibble-lookup/input.mjs "$root/input.bin"
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner" corpora/stream-order/wago.go
export AS_SIMD_BITWISE_SUITE=native-nibble-lookup AS_SIMD_BITWISE_MODULES="$root"
python3 ~/benchmark-lock.py --wait --planned-minutes 2 --owner 'as-simd: ARM64 native nibble lookup' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh arm64 "$root/input.bin" "$root/results" \
    "$root/wago-runner/wago" 65536 1048576
node corpora/bitmap/report-bitwise-groups.mjs arm64 "$root/input.bin" "$root/results" 65536 1048576
```
