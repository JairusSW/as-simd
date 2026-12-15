# Packed binary32 scaling by powers of two

The ARM64 speed profiles recognize AssemblyScript `f32x4.mul` by a
positive power-of-two literal and `f32x4.div` by the same kind of
literal. In a SIMD-free counted loop, the transform packs two binary32
values in each 64-bit GP word. The two highest exponent bits differ
exactly at biased exponents 64–191. An exponent change of up to 63 in
either direction keeps both results normal, leaving their signs and
significands intact. One integer add or subtract scales both lanes
without carrying across their boundary.

At 1 KiB and above, the profile samples five pairs spread over the
span. With at least four eligible pairs, it checks each tile and uses
packed exponent arithmetic for eligible tiles. The floating-point path
handles the other tiles, including signed zero, subnormals, overflow,
infinities, and NaNs. Bounds and overlap checks preserve load and store
ordering where a call might trap or overwrite unread input. The
conformance check covers every exponent with both signs and four
significands, an all-normal span that exercises the packed path,
unaligned and overlapping buffers, and partial writes before traps.
[WebAssembly floating-point arithmetic](https://webassembly.github.io/spec/core/exec/numerics.html#op-fmul).

## M4 Max throughput

These input MiB/s rates use 1 MiB of finite audio-range values and
combine nine-sample medians from opposite orders. The host ran on AC
with background virtualization and Docker activity.

| Runtime | Operation | Plain SIMD | Previous SWAR | Handwritten SWAR | New SWAR |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Gain ×2 | 53,753 | 23,686 | 19,794 | 35,538 |
| JavaScriptCore | Gain ×2 | 55,542 | 23,988 | 20,166 | 37,238 |
| Wago | Gain ×2 | 27,237 | 14,126 | 9,414 | 18,330 |
| V8 | Attenuate ×0.25 | 55,188 | 23,952 | 20,168 | 35,166 |
| JavaScriptCore | Attenuate ×0.25 | 55,988 | 24,437 | 20,812 | 38,357 |
| Wago | Attenuate ×0.25 | 27,726 | 14,159 | 9,392 | 18,783 |

Across the three kernels and runtimes at 1 MiB, the sampled schedule
reached 1.30–1.57× the previous SWAR path on audio-range input and
1.22–1.32× when one value in roughly every 251 came from a wider range.
On the full-exponent fixture, the range was 0.98–1.04× at 1 MiB
and 0.96–1.02× at 64 KiB. The unconditional tile check lost throughput
on the full-exponent fixture.
[Verified rates and raw samples](scale-arm64.tar.gz).

## Reproduce

```sh
npm run build:transform
out=build/float-formats/fp32-scale
runner=build/fp32-scale-wago
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 6 --owner 'as-simd: FP32 exponent scaling' -- \
  sh corpora/float-mix/scale.sh "$runner/wago"
node corpora/float-mix/scale-report.mjs "$out"
```

Set `AS_SIMD_WORD_FLOAT_SCALE=0` to restore the previous route. The
`bucket` and `probe` settings reproduce the unconditional tile check and
the original three-probe experiment, respectively.

## Ordered binary32 and binary64 gain chains

[The corpus](scale-chains.ts) applies several power-of-two gain stages to
audio and scientific values, including attenuation followed by its
inverse. The optimizer accumulates the exponent change and sign action.
It only uses the result on lanes where every intermediate exponent stays
normal. The guard admits biased exponents 64–191 for binary32 with shifts
within ±63, and 512–1535 for binary64 with shifts within ±511. On other
lanes the emitted code runs the original operations in order. A gain
chain whose final scale is one can still underflow or overflow midway.

The native schedules use two-, four-, or eight-vector tiles and share one
guard per tile. The SIMD-free profile checks two binary32 lanes or one
binary64 lane per GP word. Both paths keep their original loops for
spans that can trap or where writes can change upcoming loads. The
[handwritten reference](scale-chains-hand.ts) unrolls four ordered input
vectors with the original floating-point stages.

The independent checker rounds separately after each binary32 operation.
It covers every exponent, both signs, four significands, quieting of
arithmetic NaNs, signed zero, in-place and shifted overlap, and the
destination bytes committed before a trap. The generated timing fixtures
interpret the same bytes as either binary32 or binary64. Normal inputs
use the middle exponent range, mixed inputs introduce occasional
wide-exponent values, and the wide fixture distributes its finite
values across the full exponent range.

```sh
atock -t build -d 'as-simd: strict gain chains' -- sh -eu -c '
  npm run build:transform
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/float-mix/scale-chains.sh build x64
'
# Stage build/scale-chains/x64 and the measurement scripts on the AMD64 host.
atock -t bench -d 'as-simd: strict gain chains' -e 6m -- \
  sh corpora/float-mix/scale-chains.sh measure x64
node corpora/float-mix/scale-report.mjs build/scale-chains/x64 --chains
```

Use `AS_SIMD_NATIVE_FLOAT_SCALE=2`, `4`, or `8` to select a native
tile size. Use `AS_SIMD_WORD_FLOAT_SCALE_CHAINS=1` with
`AS_SIMD_WORD_FLOAT_STREAM=4` and `AS_SIMD_WORD_FLOAT_SCALE=sample`
to select the packed exponent chain in a SIMD-free speed build.

### Measured defaults

Rates below are input MiB/s at 1 MiB. Native ratios use the matching
stock SIMD comparison for each fixture.

| Host and runtime | Native binary64 kernel | Normal input | Mixed input |
| --- | --- | ---: | ---: |
| M4 Max JavaScriptCore | Inverted envelope | 45,609 (1.60×) | 38,969 (1.32×) |
| M4 Max JavaScriptCore | Scientific gain | 49,386 (1.66×) | 48,000 (1.59×) |
| Ryzen 5950X JavaScriptCore | Inverted envelope | 33,015 (2.28×) | 27,898 (1.90×) |
| Ryzen 5950X JavaScriptCore | Scientific gain | 32,760 (2.25×) | 32,008 (2.18×) |
| Ryzen 5950X Wago | Scientific gain | 25,113 (1.84×) | 19,486 (1.49×) |

The ARM64 JavaScriptCore speed profile selects eight-vector tiles for
binary64 chains with at least three scale operations. The AMD64 rows
record the fixed-tile schedule. The adaptive AMD64 defaults appear
below. The fixed-tile Ryzen V8 scientific gain schedule reached 3.97×
stock SIMD at 64 KiB and 3.09× at 1 MiB on normal input.

The M4 SIMD-free speed profiles use sampled exponent adjustment for
binary32 chains. The 1 MiB normal-input rates were 34,862–37,319 MiB/s
on V8, 37,168–39,942 MiB/s on JavaScriptCore, and 18,729–22,166 MiB/s on
Wago. That is 1.68–1.87× the previous packed-word controls across the
six cases. The widest-exponent inputs run through the sampled fallback.

Set `AS_SIMD_NATIVE_FLOAT_SCALE=0` or `AS_SIMD_WORD_FLOAT_SCALE_CHAINS=0`
to disable the respective defaults. Run
`sh corpora/float-mix/scale-chains.sh verify-default ARCH` after building
to compare the selected Wasm functions with the timed profiles.
The [archive](scale-chains-results.tar.gz) contains verified summaries,
raw samples, and module and input hashes for both hosts. Extract
each architecture's `results` directory into its build directory
and replay the reporting command. Add `arm64` after `--chains` when
replaying the M4 capture.

### Admission probes and adaptive handoff

The native loop can sample five vectors across an in-bounds span using
packed integer loads. Four eligible samples admit the exponent schedule.
The probe runs on spans of at least 1 KiB and every admitted tile still
checks all its lanes. The existing SIMD scheduler processes spans that
fail admission. The adaptive variant also hands off at the second
consecutive ineligible tile. It leaves that tile's destination, input
cursor, and count untouched, so the regular schedule resumes at the
first unwritten vector.

The segmented input places normal values at the probe positions and
bursts of wide exponents between them. It exercises the handoff even
when the entry probe accepts the span. The ordered kernel remains the
reference for exceptional lanes, overlaps, and trap prefixes.

```sh
atock -t build -d 'as-simd: adaptive gain chains' -- sh -eu -c '
  npm run build:transform
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/float-mix/scale-chains.sh build-adaptive x64
'
# Stage build/scale-chains-adaptive/x64 and the measurement scripts on AMD64.
atock -t bench -d 'as-simd: adaptive gain chains' -e 5m -- \
  sh corpora/float-mix/scale-chains.sh measure-adaptive x64
node corpora/float-mix/scale-report.mjs build/scale-chains-adaptive/x64 --adaptive
```

The AMD64 V8, JavaScriptCore, and Wago speed profiles select the
adaptive eight-vector schedule for binary64 chains with at least three
scale operations. `AS_SIMD_NATIVE_FLOAT_SCALE=probe8` runs the entry
probe and retains the tile loop through the span.
`AS_SIMD_NATIVE_FLOAT_SCALE=adaptive8` also enables the handoff and
allows both precisions. `AS_SIMD_NATIVE_FLOAT_SCALE=0` disables the
scale-chain schedule.

On the Ryzen 5950X at 1 MiB, the selected schedules reached the
following input MiB/s and speedups against stock SIMD in direct pairs.

| Runtime | Binary64 kernel | Normal input | Mixed input |
| --- | --- | ---: | ---: |
| V8 | Inverted envelope | 32,036 (3.23×) | 25,089 (2.39×) |
| V8 | Scientific gain | 32,392 (3.37×) | 27,022 (2.70×) |
| JavaScriptCore | Inverted envelope | 32,620 (2.29×) | 25,568 (1.86×) |
| JavaScriptCore | Scientific gain | 31,812 (2.21×) | 29,281 (2.04×) |
| Wago | Inverted envelope | 26,041 (2.07×) | 17,826 (1.59×) |
| Wago | Scientific gain | 26,304 (1.92×) | 18,749 (1.43×) |

On wide-exponent and segmented inputs, V8 and JavaScriptCore stayed
within 1% of the regular SIMD optimizer with scale-chain scheduling
disabled. Wago's scientific gain reached 0.96× that control on both
inputs. At 1 KiB the V8 binary64 cases reached 1.56–1.63× that control
on normal input and 0.98–1.00× on wide input. Run
`sh corpora/float-mix/scale-chains.sh verify-default x64` against the
adaptive build to confirm the selected functions match the benchmarked
Wasm. The [adaptive archive](scale-chains-adaptive-x64.tar.gz) includes
both comparison baselines, all four distributions, and raw samples.
