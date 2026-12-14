# Folding the MXFP4 scale into the exact dot

Each E2M1 value is a multiple of one half. A 32-element MXFP4 block
therefore sums to an integer S in quarter units, with |S| ≤ 4,608.
For finite UE8M0 codes a and b, the scaled block result is
S × 2^(a+b−256). That product fits exactly in binary64 for every
block and pair of finite scales. The direct-conversion schedule converts S
directly to FP64 and constructs the power of two with the quarter
already included. FP64 additions stay in block order and the complete
dot still rounds once to FP32. Either NaN scale still produces NaN
before attempting to read the block's element bytes.
[OCP MX 1.1, §§5.3.3, 5.4.1, and 6.1](https://www.opencompute.org/documents/ocp-microxcaling-mx-specification-v1-1-0/).

The two other exact schedules use either integer leading-zero count
to build the binary64 significand and exponent, or an exact
subtraction between two binary64 values with a common offset. For
the subtraction, the biased significands differ by S and their unit
in the last place is 2^(a+b−256). These alternatives give the runtimes
different mixes of integer and floating-point work.

The ARM64 speed profiles select direct conversion on V8 and Wago
and biased subtraction on JavaScriptCore. The SIMD-free profiles retain
their existing scale schedule. The automatic native modules match the
measured variants byte for byte. Set `AS_SIMD_MX_FP4_SCALE=0` to use the
previous schedule, or use `1`, `2`, or `3` to select direct conversion,
integer normalization, or biased subtraction.

## Apple M4 Max results

Rates are input MiB/s for one operand at 1 MiB. The report uses the
geometric mean of the median timings from both module orders. The
prior native profile emits the same MXFP4 function body as stock ASC.
The host ran on AC with background virtualization and desktop activity.

| Runtime | Prior native → selected schedule | Speedup | Stock ASC → direct conversion |
| --- | ---: | ---: | ---: |
| V8 | 6,625 → 6,849 | 1.034× | 6,656 → 6,913 |
| JavaScriptCore | 10,625 → 12,316 | 1.159× | 10,798 → 11,951 |
| Wago | 6,846 → 7,093 | 1.036× | 6,955 → 7,164 |

At 64 KiB, the selected schedules reached 1.039× on V8, 1.122× on
JavaScriptCore, and 1.024× on Wago. At 1 MiB JavaScriptCore's separate
direct-conversion pair reached 1.092×. Integer normalization reached
0.86–0.95× in the native builds. Direct conversion in SIMD-free builds
reached 0.99–1.02× with the 64 KiB table enabled.
[Paired samples, reported rates, host snapshots, and hashes](results/arm64-mx-fp4-scale.tar.gz).

The MX oracle passed on V8 and JavaScriptCore for all six native and
SIMD-free variants. Wago replayed 12,482 fixture cases per variant.
The checks include all 509 possible sums of the finite scale exponents,
cancellation, FP32 subnormal and overflow boundaries, all 25 format
pairs, and early return on NaN scales.

## Reproduce

Build the stock SIMD control and each engine's SIMD and SIMD-free
modules. The build validates SIMD feature use and checks the exact
identity of the selected ARM64 defaults.

```sh
root=build/float-formats
python3 ~/benchmark-lock.py --wait --owner 'as-simd: build MXFP4 scale comparisons' -- sh -eu -c '
npm run build:transform
sh corpora/float-formats/build-mx-fp4-scale.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/fp4-dot-wago
'
python3 ~/benchmark-lock.py --wait --owner 'as-simd: MXFP4 scale comparisons' -- sh -eu -c '
root=build/float-formats
for variant in simd-1 simd-2 simd-3 swar-1 swar-2 swar-3 plain; do
  profile=fp4-pairs-mx-scale-$variant
  sh corpora/float-formats/measure.sh "$root/fp4-dot-wago/wago" "$profile"
done'
for variant in simd-1 simd-2 simd-3 swar-1 swar-2 swar-3 plain; do
  profile=fp4-pairs-mx-scale-$variant
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
```

The [grouped-scale comparison](mx-fp4-groups.md) measures the current
V8 and Wago profiles against these single-block schedules.
