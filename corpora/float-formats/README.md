# Floating-point kernels

The public module is available from `as-simd` and
`as-simd/assembly/float`. It provides scalar and packed conversions
for FP4, FP6, FP8, FP16, and BF16, dot products over packed data, and
FP32 and FP64 buffer arithmetic.

[Compact rounding grid schedules and benchmarks](round-grid.md)

```ts
import { FloatFormat, encodeFloats, dotPacked } from "as-simd/assembly/float";

export function quantizedDot(lhs: usize, rhs: usize, a: usize, b: usize, count: usize): f32 {
  encodeFloats(lhs, a, count, FloatFormat.E2M1);
  encodeFloats(rhs, b, count, FloatFormat.E2M1);
  return dotPacked(lhs, rhs, count, FloatFormat.E2M1);
}
```

## Formats and arithmetic

| `FloatFormat` | Encoding | Overflow |
| --- | --- | --- |
| `E2M1` | OCP FP4, including signed zero and subnormals | Finite saturation |
| `E2M3`, `E3M2` | OCP FP6, including signed zero and subnormals | Finite saturation |
| `E4M3FN` | OCP FP8 E4M3, with NaN and finite exponent extremes | Finite saturation by default, NaN with `saturate=false` |
| `E5M2` | OCP FP8 E5M2, with infinity and NaN | Finite saturation by default, infinity with `saturate=false` |
| `F16` | IEEE 754 binary16 | Infinity |
| `BF16` | bfloat16 | Infinity |

`encodeFloat` accepts FP32 and returns a right-aligned `u16` code.
`decodeFloat` converts that code to FP32. Conversions round to nearest
with ties to even. For the implementation-defined FP4 and FP6 NaN
conversion, as-simd returns positive zero. Formats with NaN encodings
produce quiet NaNs. The FP8 `saturate` argument selects the conversion
policy for overflow and infinity. Overflow is determined after
rounding. For example, E4M3 rounds 464 to 448 in both modes, and
non-saturating E5M2 rounds 61,440 to infinity.
The compliance scope is the interchange encodings and the numerical
results of the exposed operations. Rounding is fixed to nearest-even
and the buffer API exposes no IEEE exception flags. Narrowing an FP32
NaN to binary16 produces a canonical quiet NaN. Narrowing to BF16
preserves the representable sign and payload while quieting the NaN.
[OCP MX 1.1](https://www.opencompute.org/documents/ocp-microxcaling-mx-specification-v1-1-0/), [OFP8 1.1, §5.2 and Appendix A](https://www.opencompute.org/documents/ocp-8-bit-floating-point-specification-ofp8-revision-1-1-final-pdf/), [IEEE 754-2019](https://standards.ieee.org/ieee/754/6210/), [BF16 format reference](https://docs.riscv.org/reference/isa/extensions/bf16min/_attachments/riscv-bfloat16.pdf).

`encodeFloat64` accepts binary64 and rounds directly to the selected format
using the same overflow and NaN policies. For example, the binary64 value
immediately above 0.25 rounds up to the FP4 code for 0.5. Converting that
value to FP32 first lands on the tie at 0.25, which rounds to zero.

`convertFloat16ToFP8(code, source, destination, saturate)` accepts a
binary16 or bfloat16 interchange code and produces one FP8 byte.
`convertFloat16BufferToFP8(dst, src, count, source, destination, saturate)`
converts disjoint buffers with two little-endian source bytes and one
destination byte per element. Both take `F16` or `BF16` as the source
and `E4M3FN` or `E5M2` as the destination. Saturation defaults to true.
Binary16 and E5M2 share an exponent layout, so this pair rounds directly
in integer lanes, processing 16 values per step with SIMD or eight with
packed integer words. [Binary16 to E5M2 schedules and measurements](half-e5m2.md).

`encodeFloats` and `decodeFloats` operate on buffers with an element
count. Compact encodings are bit-packed in little-endian order, with
the first FP4 value in the low nibble and zero padding at the end.
Allocate `ceil(count * floatBits(format) / 8)` encoded bytes and
`4 * count` FP32 bytes. Conversions require disjoint input and output
spans. Unaligned pointers and partial vector tails are supported.
[ONNX FP4 packing](https://onnx.ai/onnx/technical/float4.html), [ONNX FP6 packing](https://onnx.ai/onnx/technical/float6.html).

`dotPacked` returns FP32. FP4 uses an exact integer accumulator and
rounds once to FP32, with SIMD nibble lookups and widening signed
products when SIMD is enabled. Other packed formats and `dotF32`
use four FP32 partial sums. `dotF64` uses two FP64 partial sums.
The SIMD and scalar paths use the same reduction order and separate
multiply and add operations. `addF32`, `mulF32`, `addF64`, and
`mulF64` support a destination equal to either operand. Shifted
overlap between inputs and output is outside the buffer contract.

## Build and verify

```sh
npm run build:transform
npm run test:float
```

The GitHub Actions test workflow runs the same conformance suite.
The suite also builds the automatic ARM64 profiles for V8, JavaScriptCore,
and Wago, including the grouped MXFP4 dot schedule selected for Wago.

At `d879d609`, the 12 Wasm variants from `build.sh` were also run on a
Ryzen 5950X under Node 26.4.0. `check.mjs` passed every format encoding,
FP32/FP64 rounding boundary, packed tail, and ordered arithmetic check;
`check-mx.mjs` passed UE8M0 scaling and all 25 MX dot pairs. The eight
non-threaded native strict-dot modules passed `check-strict-dot.mjs`,
including exact trap spans. The Wasm bytes were built once on ARM64 and
copied to AMD64, so this verifies execution portability as well as the
local build. To repeat the runtime check, stage `build/float-formats` and
the three check scripts plus `exact-arithmetic.mjs` on the AMD64 host,
then pass the 12 module paths listed in `build.sh` to `check.mjs` and
`check-mx.mjs`; pass the eight native strict-dot paths listed in
`build-native-strict-dot.sh` to `check-strict-dot.mjs`.

FP4 source tuning now follows verified declarations rather than a package
path. The selector checks the dot functions, their lane and scalar
helpers, and the imported E2M1 product table before enabling its
compile-time schedules. `test:float` also compiles a renamed copy of the
source in SIMD and SIMD-free modes, compares the tuned Wasm function
bodies with the original, and checks exact products, tails, and traps.
Changed helper arithmetic or table entries fail the selector. This
guarded source specialization remains distinct from the general
loop-lowering passes.

The oracle covers every 16-bit source encoding to both FP8 formats in
both saturation modes. A separate bit-pattern fixture checks OFP8
Appendix A's 464 and 61,440 overflow ties and their neighbors in FP32,
binary16, and bfloat16, along with signed zero, subnormal rounding,
and infinity. Both the scalar and buffer entry points use these cases.
Fixed binary32 inputs also check narrowing to binary16 and bfloat16 at
the zero/subnormal, subnormal/normal, and largest finite/infinity ties.
Each fixture includes the adjacent binary32 values, both signs, and both
settings of the shared conversion API's `saturate` argument. Binary16 and
bfloat16 round overflow to signed infinity in both settings.
Binary64 narrowing tests every destination midpoint and its two immediate
binary64 neighbors, with both signs, both saturation settings, and raw
binary64 NaN payloads.
The oracle also covers every encoded bit pattern, every
finite rounding midpoint and its adjacent FP32 values, overflow boundaries, packing
tails, and unaligned spans. The exact FP4 dot tests cross SIMD accumulator
flushes and preserve a quarter through cancellation of partial sums outside
the FP32 exact-integer range. Fixed ONNX payloads check the FP4 and both FP6 byte layouts
independently of the packing oracle, including signed zero and final-byte
padding. Runtimes with `DataView.getFloat16` and `setFloat16` cross-check
binary16 widening and narrowing against ECMAScript's binary16 conversions.
Mixed-lane conversion blocks cover every binary32 exponent with
both signs and eight significands per sign, including raw signaling NaNs.
Both saturation settings use independent expected bytes for the scalar
and SIMD paths. FP32 and FP64 cases cover adjacent ties, rounding across
the normal/subnormal boundary, overflow at the signed halfway point,
signed zero, invalid operations, and dot products that would change with
fused multiply-add or a reordered reduction. An integer-only oracle also
checks 4,581 operand pairs for each precision through addition and
multiplication and rounds each operation in 1,977 dot products across
both precisions. The dot cases cover empty reductions, varying vector
tails, cancellations, and raw signaling NaNs in each lane. The checks
compare raw result bits for signed zeros, finite values, and infinities.
Arithmetic NaNs must satisfy WebAssembly's quiet-bit and canonical-payload
rules. Wago replays the same raw-bit arithmetic fixtures.
The build checks SIMD-free
modules with SIMD features disabled in the validator and exercises the
as-simd transform entry point. [WebAssembly Core Specification, numeric semantics](https://www.w3.org/TR/wasm-core/).
[ECMAScript binary16 conversion](https://tc39.es/ecma262/multipage/structured-data.html#sec-dataview.prototype.setfloat16).

The strict checks run in Node (V8) or Bun (JavaScriptCore). The Bun
build used here supports standard SIMD. After the build, use this
command sequence to compare Wago's packed conversions directly with
the same independent reference bytes. This covers all 524,288 direct
OFP8 conversion bytes per module, FP32 narrowing at every finite
midpoint and its neighbors, and exact FP32 widening of every code,
including signed zero and quieted NaN payloads. The BF16 buffer fixture
replays 524,288 binary32 inputs on Wago, crossing every retained halfword
with eight discarded halfwords around rounding boundaries and NaN cases.
Wago also checks every pair of FP4 codes in a dot product and verifies that
a quarter survives native accumulator flushes. Its arithmetic fixtures cover
FP32 and FP64 halfway rounding, gradual underflow, signed zero, invalid
operations, and separate multiply and add in vector bodies and
scalar tails. The MXFP4 cases cover signed halfway rounding,
subnormal output at the smallest UE8M0 scale, non-finite inputs,
NaN blocks, and cancellation across large block products.
The MX conversion fixture checks both scaling policies across all five
formats, including signed quantization midpoints and the neighbors of
exponent-adjustment thresholds throughout the binary32 range.
Fixed scale and private codes from the MX format tables check the minimum
UE8M0 scale and its neighbors. For both scaling policies, each lane also
receives signed infinities, quiet NaNs, and signaling NaNs as raw binary32
bits. The check expects a NaN block scale and as-simd's chosen zero payload.
It also crosses every UE8M0 scale code with every private element code
across the five formats, for 167,936 distinct combinations.
The oracle checks decoded FP32 bits for finite values and infinities,
including the sign of zero, and checks the NaN class for NaN results.
The same Wago fixture checks all 25 ordered MX format pairs on multiple
blocks, a NaN scale on either operand, cancellation across products
outside FP32 range, and signed infinity when the final dot overflows.
It checks a NaN scale in every slot of a four-block MXFP4 group and its
tail, with minimum and maximum finite scales in neighboring slots.
Fixed powers-of-two dot cases check the FP32 rounding after FP64 block
accumulation for every pair. They include signed underflow to zero,
two half-subnormals that sum to one subnormal, ties at the subnormal/normal
boundary, overflow at the halfway point, and a subnormal that survives
cancellation of two products outside FP32 range.
It also checks private FP8 NaNs and infinities in mixed-format dots
with finite scales, including infinity multiplied by zero.

On ARM64 Wago, the transform skips function-wide SIMD constant hoisting
when a function has at least 1,024 vector locals and parameters before
Binaryen coalesces them. The compact encoder dispatches between formats
in one function and meets that cutoff after inlining. Hoisting constants
across its format paths exhausted the pinned Wago allocator. The guard
preserves the other loop optimizations and the existing 24-program Wago
module byte for byte.

```sh
out=build/float-formats
set -- "$out/scalar.wasm" "$out/simd.wasm" "$out/transformed.wasm" \
  "$out/transformed-simd.wasm" "$out/grouped.wasm" "$out/arm64-v8.wasm" \
  "$out/arm64-jsc.wasm" "$out/arm64-wago.wasm" "$out/fp4-sign-fold.wasm"
bun corpora/float-formats/check.mjs "$@"
bun corpora/float-formats/check-mx.mjs "$@"
AS_SIMD_FLOAT_VECTORS="$out/conversions.json" node corpora/float-formats/check.mjs "$out/scalar.wasm"
AS_SIMD_MX_VECTORS="$out/mx-conversions.json" node corpora/float-formats/check-mx.mjs "$out/scalar.wasm"
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-float" corpora/float-formats/check-wago.go
"$out/wago-float/wago" "$out/conversions.json" "$@" "$out/relaxed.wasm" "$out/auto-dot.wasm"
"$out/wago-float/wago" "$out/mx-conversions.json" "$@" "$out/relaxed.wasm" "$out/auto-dot.wasm"
```

### Independent binary16 reference

CI also checks the conversion fixtures against a checksum-verified
Berkeley SoftFloat 3e release. The adapter compares exact interchange bits for all finite values,
signed zeros, and infinities, and requires a quiet NaN from both
implementations for NaN results. It covers widening every binary16
code and narrowing binary32 and binary64 around every binary16
rounding midpoint. [Berkeley SoftFloat 3e](https://www.jhauser.us/arithmetic/SoftFloat.html).

```sh
AS_SIMD_FLOAT_VECTORS=build/float-formats/conversions.json npm run test:float
sh corpora/float-formats/verify-softfloat-f16.sh build/float-formats/conversions.json
```

## Benchmark

### FP32 to BF16 buffer conversion

The SIMD-free encoder rounds two binary32 values in a 64-bit register.
It derives the nearest-even increment from each discarded halfword
and uses one NaN test per packed word to preserve the retained payload
and force the quiet bit. The ARM64 V8 and JSC transform profiles round
eight values with SIMD and gather the retained halfwords in one byte
shuffle. Wago keeps the shift-and-narrow SIMD schedule.

Apple M4 Max on AC power, 1 MiB of binary32 input with mixed signs and
exponents. Rates are input MiB/s, taken from nine measured rounds in
each module order with 4 MiB of input per round. Wago was pinned at
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

| Engine | Scalar | Packed integer | Shift-and-narrow SIMD | SIMD + integer | Shuffle SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 7,982 | 9,202 | 16,299 | 15,042 | 17,995 |
| JavaScriptCore | 6,382 | 9,759 | 23,463 | 17,838 | 27,633 |
| Wago | 4,690 | 7,538 | 15,725 | 11,688 | 14,611 |

The conformance suite visits every retained BF16 halfword with eight
discarded halfwords, including values on each side of a tie. It also
checks unaligned buffers, signed zero, infinities, quieting of NaNs,
and the stores visible when the next scalar access traps.

```sh
out=build/float-formats/bf16-wago
sh corpora/json-as/digit-runs/build-wago.sh "$out" corpora/stream-order/wago.go
atock -t bench -d 'as-simd BF16 encode' -e 5m -- \
  sh corpora/float-formats/measure-bf16-encode.sh "$out/wago"
```

### NaN classification in compact encoders

The encoder compares three ways to detect NaNs before rounding FP32
into FP4, FP6, FP8, binary16, or bfloat16. The original unsigned
comparison uses the sign-cleared bits. The signed comparison uses
the same ordering once the sign bit is clear. The floating comparison
compares each lane with itself. It leaves the original bits available
to the integer rounding and packing code, including the retained
bfloat16 payload. A fourth profile uses the floating comparison and
masks the bfloat16 rounding bias before adding it.

The conformance run exercises the public conversion API with both
NaN signs, signaling and quiet payloads, infinities, signed zeros,
finite rounding boundaries, and bit-packed tails. The timing fixture
contains seven standalone encoders and runs finite and non-finite-heavy
input at aligned and one-byte-offset placements.

On the Ryzen 5950X, the selected AMD64 profiles improved the geometric
mean across all seven encoders by 8.8–9.9% on V8, 9.6–10.5% on
JavaScriptCore, and 10.2–11.5% on Wago across both sizes and placements.
Rates below are input MiB/s against the previous transform at 1 MiB.

| Runtime and fixture | Conversion | Previous → selected | Speedup |
| --- | --- | ---: | ---: |
| V8, aligned non-finite input | E2M3 | 5,057 → 6,288 | 1.24× |
| JavaScriptCore, aligned non-finite input | E4M3FN | 4,828 → 5,941 | 1.23× |
| Wago, offset finite input | BF16 | 11,964 → 15,661 | 1.31× |

The AMD64 speed profiles use the floating comparison. Wago also masks
the bfloat16 rounding bias. V8 E3M2 lost up to 4% in the comparison.
Set `AS_SIMD_FLOAT_NAN_MASK=0` and `AS_SIMD_BF16_ROUND_MASK=0` to
restore the previous encoders. The generic IR rewrite accepts raw
binary32 and binary64 NaN tests over sign-cleared vectors in user code.
For native AMD64 speed builds targeting V8, JavaScriptCore, or Wago, the
generic pass also uses the original input of a saved magnitude when it can
prove the correspondence across every assignment. The NaN check and the
sign-clearing operation can then use the same input independently.
`AS_SIMD_FLOAT_NAN_TESTS=0` disables the generic pass. Mode `1` uses the
equivalent signed integer comparison for unsigned FP32 predicates, mode
`2` uses a floating comparison on the saved magnitude, and mode `3` also
recovers the original input. An explicit `AS_SIMD_FLOAT_NAN_MASK` setting
controls the library schedule and leaves the generic pass opt-in.

On M4 Max at 1 MiB, the floating comparison averaged 0.98× the prior
V8 profile and 0.95–0.96× the prior JavaScriptCore profile. Wago
averaged 1.04–1.05× with vector pinning disabled for every build,
because the pinned runner exhausted vector registers while compiling
the control module. ARM64 keeps its prior schedules.

The [capture](results/nan-masks.tar.gz) contains both architectures,
raw timing samples, exact Wasm, and checksums. It compares each schedule
with both the previous optimizer and stock SIMD.

```sh
arch=x64
atock -t test -- sh -ec 'npm run build:transform; sh corpora/float-formats/nan-masks.sh "$1" build' sh "$arch"
atock -t build -- sh corpora/float-formats/nan-masks.sh "$arch" runner
atock -t bench -d 'as-simd: NaN mask schedules' -- taskset -c 2 \
  sh corpora/float-formats/nan-masks.sh "$arch" measure
sh corpora/float-formats/nan-masks.sh "$arch" report
```

On ARM64 use `arch=arm64` and replace `taskset -c 2` with
`env WAGO_ARM64_NO_V128_PINS=1`. To replay, unpack the archive, set
`AS_SIMD_NAN_MASK_DIR` to the extracted architecture directory, and
regenerate `finite.bin` and `nonfinite.bin` there with
`corpora/float-formats/input.mjs` using `nan-masks-finite` and
`nan-masks-nonfinite` respectively. Run the same report command.

### Automatic NaN checks through locals

The [standalone AssemblyScript fixture](nan-locals.ts) canonicalizes NaNs
in nonnegative FP32 and FP64 magnitude streams. It uses only built-in SIMD
instructions. The qualification command compares the default and disabled
profiles against a bitwise oracle on unaligned buffers, including signed
zero, infinities, and signaling and quiet NaNs.

On a Ryzen 5950X, the generic pass replaced all 29 integer NaN predicates
in the seven packed encoders. The V8, JavaScriptCore, and Wago builds were
each byte-identical to their corresponding hand-tuned floating comparison
build. Each run compared stock SIMD (`plain`), the transform with this rule
disabled (`control`), the handwritten floating comparisons (`hand`), the
comparison on the saved magnitude (`local`), and the automatic original-input
comparison (`auto`). All profiles in this experiment use the same BF16
rounding schedule.

The table shows the ranges of geometric means over the seven encoders
at 1 MiB, with finite and non-finite-heavy fixtures at byte offsets 0 and 1.

| Runtime | Automatic vs. stock SIMD | Automatic vs. transform control |
| --- | ---: | ---: |
| V8 | 1.60–1.61× | 1.09–1.15× |
| JavaScriptCore | 1.12–1.13× | 1.10–1.11× |
| Wago | 1.22–1.24× | 1.10–1.12× |

For aligned finite input, V8 E2M3 rose from 2,960 to 6,284 MiB/s against
stock SIMD. For aligned non-finite input, JavaScriptCore E5M2 rose from
5,281 to 5,931 MiB/s when the comparison used the original input instead
of the saved magnitude. Wago BF16 reached 15,468 MiB/s on offset
non-finite input versus the control's 13,018 MiB/s.

The [AMD64 capture](results/nan-locals-x64.tar.gz) includes the Wasm files,
raw timing samples, hashes, and a throughput table. To reproduce it on AMD64:

```sh
export AS_SIMD_NAN_LOCAL=1 AS_SIMD_PAIRED_SIZES=1048576
atock -t test -- sh -ec 'npm run build:transform; sh corpora/float-formats/nan-masks.sh x64 build; sh corpora/float-formats/nan-masks.sh x64 qualify'
atock -t build -- sh corpora/float-formats/nan-masks.sh x64 runner
atock -t bench -d 'as-simd: compare NaN local scheduling' -- taskset -c 2 \
  sh corpora/float-formats/nan-masks.sh x64 measure
sh corpora/float-formats/nan-masks.sh x64 report
```

### Strict FP32 and FP64 dot products without SIMD

The optimizer recognizes the [ordinary SIMD dot loops](strict-dot.ts) in
both lane-specific and generic `v128` syntax. When SIMD is disabled, it
keeps each partial sum in an FP local and schedules independent products
ahead of the additions. Each lane still receives its products in input
order, with individual rounding after multiplication and addition.
The final horizontal sum retains the source tree. The conformance
cases distinguish fused multiply-add and reassociated sums and cover
NaNs, underflow, aliases, and traps. Shared-memory builds retain the
original lowering.

On ARM64, the V8 and JavaScriptCore speed profiles use one FP32 vector's
worth of products per batch and four FP64 vectors' worth. Wago uses four
for FP32 and two for FP64. The settings reflect the measured schedules.
Set `AS_SIMD_WORD_FLOAT_DOT=0` to disable the pass, or set it to
`1`, `2`, or `4` to pick the batch size for both precisions.

Rates are MiB/s per input at 1 MiB, paired with the handwritten scalar
kernel. Parentheses give the speedup against that kernel.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP32 correlation | 19,130 (0.99×) | 19,661 (1.00×) | 15,058 (1.32×) |
| FP64 correlation | 23,432 (1.06×) | 23,611 (1.07×) | 21,044 (1.13×) |

Against the previous SIMD-free polyfill, the selected schedules reach
112–170×. Against plain SIMD they reach 0.73–1.07×. This capture ran on
AC power with background virtualization and indexing.
[Raw samples, module hashes, and paired rates](results/arm64-strict-dot).

```sh
npm run build:transform
sh corpora/float-formats/build-strict-dot.sh
out=build/float-formats/strict-dot
node corpora/float-formats/input.mjs "$out/input.bin"
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
atock -t bench -d 'as-simd: strict floating-point dots' -e 3m -- \
  sh corpora/float-formats/measure-strict-dot.sh "$out/wago-build/wago"
node corpora/float-formats/report.mjs "$out/results" arm64 strict-dot
```

### Native SIMD scheduling for strict dot products

The native scheduler recognizes both vector-count loops and the
scalar-element-count loops used by `dotF32` and `dotF64`. It checks that
both grouped input spans fit in memory before using static load offsets.
The original loop handles the remainder and unchecked spans. Staged
schedules compute several products before consuming them in the original
add chain. Ordered schedules interleave each multiply with its add.

At 1 MiB on M4 Max, the four-vector staged schedule measured 1.08–1.11×
plain SIMD on V8, 1.13–1.14× on JavaScriptCore, and 0.99× on Wago. Against
the existing optimizer, it measured 0.98–1.02× across the same cases.
The ordered and eight-vector schedules showed similarly small differences
against the existing optimizer. The schedule is opt-in.
[Raw samples, module hashes, and paired rates](results/arm64-native-strict-dot).

Set `AS_SIMD_NATIVE_STRICT_DOT=staged4` to enable the four-vector staged
schedule. The benchmark also builds `staged2`, `staged8`, and
`ordered4`. The capture ran on AC power with background virtualization
and indexing.

```sh
npm run build:transform
sh corpora/float-formats/build-native-strict-dot.sh
out=build/float-formats/native-strict-dot
node corpora/float-formats/input.mjs "$out/input.bin"
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
atock -t bench -d 'as-simd: native strict FP dots' -e 3m -- \
  sh corpora/float-formats/measure-strict-dot.sh "$out/wago-build/wago" native-strict-dot
node corpora/float-formats/report.mjs "$out/results" arm64 native-strict-dot
```

### SIMD-free signal arithmetic

The [signal corpus](signal.ts) exercises FP32 amplitude quantization,
FP64 grid overlap, and a packed pseudo-clamp control. The transform keeps
strict square roots, clamps, and rounding in scalar FP locals across
each supported chain. The generated Wasm cuts reinterpret operations
from 52 to 12 in the FP32 quantizer and from nine to one in the FP64
grid overlap.
The pseudo-clamp retains its packed selection. The conformity checks
cover nearest-even ties, signed zero, NaNs, and scratch writes before
an out-of-bounds load. Raw-bit pseudo-extrema fixtures verify that
selection preserves the original operand, including signaling NaNs.
[WebAssembly floating-point semantics](https://www.w3.org/TR/wasm-core/).

```sh
npm run build:transform
node transform/__tests__/float-lanes.test.mjs
for engine in v8 jsc wago; do
  sh corpora/float-formats/build-signal.sh arm64 "$engine"
done
root=build/float-formats/signal
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go
dir="$root/arm64/wago"
AS_SIMD_STREAM_SWEEP_BYTES=65536 "$root/wago-build/wago" "$dir" "$dir/input.bin" check \
  227dfd64ddb3760ae8547eb69a27da38c6cd8676 float-formats-signal
atock -t bench -d 'as-simd: strict floating-point signal lanes' -e 5m -- \
  sh corpora/float-formats/measure.sh "$root/wago-build/wago" signal
node corpora/float-formats/report.mjs build/float-formats/signal-results arm64 signal
```

The timing script uses distinct deterministic input streams at both
64 KiB and 1 MiB. The optimized module runs against native SIMD,
the direct polyfill, and the optimizer with scalar FP lanes disabled.
V8 and JavaScriptCore run separate pairs. Wago runs all four profiles
in both orders. The reporter verifies both the fixture and module hashes.

At 1 MiB on M4 Max, rates are MiB/s for one input span. The scalar-lane
column uses the pair against the packed optimizer. Numbers in parentheses
are paired speedups against that optimizer.

| Kernel | Engine | Native SIMD | Direct polyfill | Packed optimizer | Scalar lanes |
| --- | --- | ---: | ---: | ---: | ---: |
| FP32 amplitude quantizer | V8 | 26,614 | 58 | 2,093 | 5,544 (2.63×) |
| FP32 amplitude quantizer | JavaScriptCore | 24,311 | 69 | 2,477 | 6,082 (2.46×) |
| FP32 amplitude quantizer | Wago | 18,699 | 46 | 1,067 | 3,874 (3.63×) |
| FP64 grid overlap | V8 | 35,284 | 64 | 18,192 | 18,070 (1.00×) |
| FP64 grid overlap | JavaScriptCore | 29,527 | 77 | 13,986 | 13,792 (0.99×) |
| FP64 grid overlap | Wago | 18,302 | 51 | 5,824 | 8,105 (1.39×) |
| FP32 pseudo-clamp | V8 | 35,615 | 116 | 6,914 | 6,876 (1.00×) |
| FP32 pseudo-clamp | JavaScriptCore | 29,678 | 139 | 7,507 | 7,559 (1.01×) |
| FP32 pseudo-clamp | Wago | 5,864 | 94 | 4,181 | 4,149 (0.99×) |

At 64 KiB the quantizer gained 2.41–3.65×. Wago's FP64 grid loop
gained 1.41×, while both JavaScript engines stayed within 3% of the
packed optimizer. Native SIMD led all three kernels at both sizes.
The host ran on AC power with background VM and indexing activity.
Extract the raw archive and point the report command at that directory
to regenerate the rates against rebuilt modules.
[Paired rates](results/arm64-signal.jsonl),
[raw samples and host snapshots](results/arm64-signal.tar.gz).

#### Direct scalar float loads and stores

`AS_SIMD_WORD_FLOAT_MEMORY=direct` loads and stores scalar FP lanes
with typed memory instructions on private SIMD-free memory. In the
FP32 quantizer it replaces four `i64.load`, two `i64.store`, and twelve
reinterpret instructions with eight `f32.load` and four `f32.store`
instructions. The arithmetic stays in scalar float locals. The last lane
is stored first, so a short destination traps before any lane changes.
Both profiles support constant store offsets. The `direct` profile also
supports constant load offsets. Those offsets retain Wasm's non-wrapping
effective address semantics.
The original paths handle shared memory and explicit scratch readers.
`AS_SIMD_WORD_FLOAT_MEMORY=store` uses typed stores with the original
packed loads. The explicit settings also cover single-operation maps,
including the cohort's `vectorGain` and `vectorBias`.

The ARM64 SIMD-free speed profiles select typed memory for arithmetic
chains that reuse an intermediate, stay in one precision, and consume
two ordinary vector loads. V8 uses typed stores for FP32 and typed loads
and stores for FP64. JavaScriptCore selects typed memory for FP64. Wago
selects typed loads and stores for both precisions. Set
`AS_SIMD_WORD_FLOAT_MEMORY=0` to reproduce the previous optimizer.
The build emits `default.wasm` alongside the measured comparison
profiles. The default signal function bodies match the selected profiles.
[WebAssembly memory semantics](https://webassembly.github.io/spec/core/exec/instructions.html#memory-instructions).

On M4 Max, V8 TurboFan emits 13 GP/FP register-transfer `fmov`
instructions in the complete quantizer with the existing optimizer.
It emits nine with typed stores and one with typed loads and stores.
These are static instruction counts. The listing is reproducible with
the signal memory builds and `--register-transfers`.
[Native instruction counts and Wasm hashes](results/arm64-signal-memory-codegen.json).

At 1 MiB on M4 Max, typed loads and stores reached these input rates in
MiB/s. Each pair compares against the previous SIMD-free optimizer.

| Runtime | FP32 envelope quantization | FP64 grid overlap |
| --- | ---: | ---: |
| V8 | 5,568 → 5,404 (0.97×) | 18,135 → 19,765 (1.09×) |
| JavaScriptCore | 6,119 → 5,082 (0.83×) | 13,806 → 19,572 (1.42×) |
| Wago | 3,887 → 4,163 (1.07×) | 8,147 → 8,956 (1.10×) |

The FP32 pseudo-clamp stayed within 0.4% across the three engines at
both sizes. Typed stores alone improved the FP32 quantizer by 3.7% on
V8 and were within 1% on JavaScriptCore and Wago at 1 MiB. Plain SIMD
led all three kernels in their direct comparisons.
[Verified rates](results/arm64-signal-memory.jsonl),
[raw samples and host snapshots](results/arm64-signal-memory.tar.gz).

```sh
for engine in v8 jsc wago; do
  sh corpora/float-formats/build-signal.sh arm64 "$engine" memory
done
root=build/float-formats/signal-memory
node corpora/alu-mix/native-instructions.mjs --register-transfers \
  "$root/arm64/v8/auto.wasm" "$root/arm64/v8/direct-store.wasm" "$root/arm64/v8/direct-memory.wasm"
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go
atock -t bench -d 'as-simd: scalar floating-point memory' -e 10m -- \
  sh corpora/float-formats/measure.sh "$root/wago-build/wago" signal-memory
node corpora/float-formats/report.mjs build/float-formats/signal-memory-results arm64 signal-memory
```

#### Guarded streams with two floating-point inputs

The SIMD-free transform can batch a loop that advances two input cursors
and a destination by 16 bytes each iteration. It traces a straight-line
floating-point expression, including private helpers such as `overlap`
in [signal.ts](signal.ts). Each lane retains its operation order and
precision. Pseudo-minimum and pseudo-maximum retain the first operand's
bits on ties and unordered comparisons. The bulk loop checks both input
spans, the output span, and forward aliasing. The single-vector fallback
loads both inputs before storing and tests the last output lane first.
Shared memory and memory64 use the ordinary lowering.

The ARM64 V8 profile batches pairs of FP32 pseudo-clamp vectors. The Wago
profile batches pairs of FP64 vectors for maps that round input edges with
both `ceil` and `floor`. Set `AS_SIMD_WORD_FLOAT_BINARY_STREAM=0` to compare
with the preceding SIMD-free optimizer. Set it to `2`, `4`, or `8` to try
that batch width on any supported expression. Set
`AS_SIMD_WORD_FLOAT_BINARY_MEMORY=words` to pack two FP32 lanes into each
64-bit load and store, or `direct` for typed lane memory operations.

At 1 MiB per input on the M4 Max, the paired SIMD-free measurements were
as follows in MiB/s per input.

| Runtime | FP32 pseudo-clamp, previous → default | FP64 grid overlap, previous → default |
| --- | ---: | ---: |
| V8 | 6,969 → 9,954 (1.43×) | 19,696 → 19,854 |
| JavaScriptCore | 7,727 → 7,699 | 19,179 → 19,269 |
| Wago | 4,226 → 4,206 | 9,032 → 10,208 (1.13×) |

At 64 KiB the selected loops gained 1.50× and 1.13×, respectively.
Plain SIMD led both selected loops. At 1 MiB it reached 37,050 MiB/s
for the V8 pseudo-clamp and 18,919 MiB/s for Wago grid overlap.
The sweep tested three batch widths and paired 64-bit memory. It also
covered the FP32 envelope quantizer, where even the best improvement was
small and runtime-specific. The host used AC power with background VM
and indexing activity. [Verified rates](results/arm64-signal-stream.jsonl),
[raw samples and host snapshots](results/arm64-signal-stream.tar.gz).

```sh
npm run build:transform
arch=$(node -p process.arch)
for engine in v8 jsc wago; do
  sh corpora/float-formats/build-signal.sh "$arch" "$engine" stream
done
out=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$out/signal-stream-wago"
atock -t bench -d 'as-simd: two-input floating-point streams' -e 10m -- \
  sh corpora/float-formats/measure.sh "$out/signal-stream-wago/wago" signal-stream
node corpora/float-formats/report.mjs "$out/signal-stream-results" "$arch" signal-stream
```

#### Standalone cohort gain and bias

For the standalone cohort's `vectorGain` and `vectorBias`, TurboFan goes
from eight GP/FP transfers per function to zero. The direct build has
16 static arithmetic instruction sites per function compared with four
in the baseline, so the listings also differ in loop expansion.
[Module hashes and instruction counts](results/arm64-cohort-float-map-codegen.json).

```sh
out=build/float-standalone-maps
mkdir -p "$out"
unset AS_SIMD_WORD_FLOAT_LANES
for profile in baseline direct; do
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 AS_SIMD_WORD_FLOAT_MEMORY="$profile" \
    node_modules/.bin/asc corpora/applications/buffers.ts --config none --disable simd \
    -O3 --transform ./transform --exportRuntime -o "$out/$profile.wasm"
done
node corpora/alu-mix/native-instructions.mjs --register-transfers "$out/baseline.wasm" "$out/direct.wasm"
```

### Removing redundant floating-point rounding

The transform proves when scalar or SIMD lanes are already integral.
It tracks rounding operations, integral constants, and arithmetic that
keeps those values integral at the original precision. A later `ceil`,
`floor`, `trunc`, or `nearest` can then reuse the preceding result.
For grid overlap this removes `trunc` after subtracting two rounded
edges. The subtraction, negation, and clamp retain their order. Tests
cross signed zeros, infinities, subnormals, and NaNs, and verify that
rounding removal preserves the evaluation of an imported operand.
[WebAssembly floating-point operations](https://webassembly.github.io/spec/core/exec/numerics.html#floating-point-operations).

`AS_SIMD_FLOAT_ROUNDING=0` restores the previous expression pass.
`AS_SIMD_GROUPED_STORES=floatEdges2`, `floatEdges4`, or `floatEdges8`
stages two independent streams of `ceil` and `floor` operations before
the subtraction and stores. The shared loop machinery checks spans
and forward aliasing before staging. The original ordering handles
the tail and unsafe spans. ARM64 Wago selects two-vector staging for
short FP64 expression chains with two independently rounded loads.
`AS_SIMD_FLOAT_EDGE_STAGES=0` disables that automatic selection.

At 1 MiB per input on M4 Max, the grid kernel reached the following rates
in MiB/s per input. JavaScriptCore and V8 use rounding elimination alone.
Wago's selected loop matched the measured two-vector schedule.

| Runtime | Plain SIMD | Selected as-simd | vs. plain SIMD |
| --- | ---: | ---: | ---: |
| V8 | 36,538 | 38,078 | 1.03× |
| JavaScriptCore | 29,329 | 35,318 | 1.21× |
| Wago | 19,360 | 26,736 | 1.38× |

At 64 KiB, JavaScriptCore reached 1.54× plain SIMD. Two-vector staging
added 2.5% at 64 KiB and 5.5% at 1 MiB on Wago. The staged four-vector
comparison was near parity with handwritten code on JavaScriptCore,
6.6% ahead on Wago, and 9.2% behind on V8 at 1 MiB. The host used AC
power with background virtualization and indexing activity.
[Verified rates](results/arm64-signal-rounding.jsonl),
[raw samples and host snapshots](results/arm64-signal-rounding.tar.gz).

```sh
npm run build:transform
arch=$(node -p process.arch)
for engine in v8 jsc wago; do
  sh corpora/float-formats/build-signal-rounding.sh "$arch" "$engine"
done
out=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$out/signal-rounding-wago"
atock -t bench -d 'as-simd: native floating-point rounding' -e 10m -- \
  sh corpora/float-formats/measure.sh "$out/signal-rounding-wago/wago" signal-rounding
node corpora/float-formats/report.mjs "$out/signal-rounding-results" "$arch" signal-rounding
```

### Staged native SIMD square roots

The ARM64 speed profiles stage independent square roots in FP32
arithmetic chains with two input streams. JavaScriptCore groups four
blocks and Wago groups two. The grouped path checks full memory spans
and forward aliasing before moving any loads. The original loop
handles unsafe spans and remaining blocks. Set `AS_SIMD_FLOAT_STAGES=0`
to restore the earlier profile. The experimental
`AS_SIMD_GROUPED_STORES=floatStages4` option also accepts FP64 square
roots and lets other targets try the same schedule.

The [native comparison](build-signal-native.sh) tests group widths of
two, four, and eight vectors, a load-only schedule, and the
[handwritten four-vector loop](signal-native-hand.ts). It checks the
generated loop widths and covers signed zero, NaNs, buffer overlap,
and partial writes on traps. The build also checks that automatic
selection produces the measured loop. The timing driver retains the
earlier default as a baseline.

On M4 Max at 1 MiB, the selected schedules gave the following
quantizer rates in input MiB/s. The speedups use independent pairs
against plain SIMD and handwritten SIMD.

| Engine | Group width | Plain SIMD | Staged SIMD | vs. plain SIMD | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 4 | 26,871 | 27,336 | 1.02× | 1.02× |
| JavaScriptCore | 4 | 24,685 | 27,343 | 1.11× | 1.01× |
| Wago | 2 | 18,617 | 24,399 | 1.31× | 1.15× |

At 64 KiB, the same schedules reached 1.03×, 1.12×, and 1.32× plain
SIMD respectively. Grouping the loads alone reached only 0.74–0.81×
plain SIMD on the JavaScript engines at both sizes. Wago's existing
optimizer reached 1.25–1.29× plain SIMD before staging. The host ran
on AC power with an active VM and desktop.
[Paired rates](results/arm64-signal-native.jsonl),
[raw samples and host snapshots](results/arm64-signal-native.tar.gz).

```sh
npm run build:transform
for engine in v8 jsc wago; do
  sh corpora/float-formats/build-signal-native.sh arm64 "$engine"
done
root=build/float-formats/signal-native
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go
atock -t bench -d 'as-simd: native FP SIMD stage scheduling' -e 4m -- \
  sh corpora/float-formats/measure.sh "$root/wago-build/wago" signal-native
node corpora/float-formats/report.mjs build/float-formats/signal-native-results arm64 signal-native
```

### Direct rounding from binary16 and bfloat16 to OFP8

Binary16 → E4M3 and both bfloat16 conversions now round normal
results directly in the source encoding after rebiasing the exponent.
The subnormal path uses a separate FP32 addition to round to the
destination grid. SIMD uses eight 16-bit lanes for normal rounding
and packs 16 output bytes in each store. Binary16 → E5M2 retains
its integer-only kernel and has identical function bodies in both
benchmark builds.

The paired capture compares revision `487e0598` with `3bbfd097` at
the same SIMD setting. The table gives SIMD input MiB/s and speedup
at 1 MiB per call. M4 Max ran on battery with a background VM and
compiler activity during the capture.

| Conversion | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Binary16 → E4M3 | 5,455 (2.10×) | 8,121 (2.28×) | 5,816 (2.51×) |
| Bfloat16 → E4M3 | 6,071 (1.64×) | 8,788 (1.79×) | 6,561 (2.07×) |
| Bfloat16 → E5M2 | 6,028 (1.63×) | 8,713 (1.79×) | 5,958 (1.92×) |

The three SIMD-free conversions improved 3.95–5.19× at 1 MiB and
1.38–2.08× at 64 KiB. The unchanged SIMD-free control varied from
0.90× to 1.18× across engines and buffer sizes.
[SIMD rates](results/arm64-fp8-convert-simd.jsonl), [SIMD-free rates](results/arm64-fp8-convert-swar.jsonl), [raw samples](results/arm64-fp8-convert-direct.tar.gz).

```sh
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
for profile in fp8-convert-simd fp8-convert-swar; do
  sh corpora/float-formats/build-fp8-convert.sh "$profile"
done
atock -t bench -d 'as-simd: direct FP8 conversions' -e 10m -- sh -eu -c '
  root=build/float-formats
  for profile in fp8-convert-simd fp8-convert-swar; do
    sh corpora/float-formats/measure.sh "$root/wago-build/wago" "$profile"
    node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
  done
'
```

### Initial OFP8 conversion results at `3bbfd097`

The SIMD-free and native SIMD builds use the same public buffer API.
The fixture samples raw 16-bit codes and the benchmark checks output
bytes before timing both module orders. Rates count source bytes.

| Conversion | V8 MiB/s | JavaScriptCore MiB/s | Wago MiB/s |
| --- | ---: | ---: | ---: |
| Binary16 → E4M3 | 2,674 (6.20×) | 3,729 (8.73×) | 2,355 (6.26×) |
| Binary16 → E5M2 | 11,994 (3.63×) | 18,694 (8.03×) | 11,131 (6.20×) |
| Bfloat16 → E4M3 | 3,776 (8.17×) | 5,244 (11.28×) | 3,054 (7.73×) |
| Bfloat16 → E5M2 | 3,765 (7.76×) | 5,133 (10.57×) | 3,035 (7.27×) |

The table shows SIMD throughput and speedup over the SIMD-free build at
1 MiB per call on M4 Max on AC power with background VM and indexing activity.
[Both buffer sizes](results/arm64-fp8-convert.jsonl), [raw samples and host snapshot](results/arm64-fp8-convert.tar.gz).

```sh
sh corpora/float-formats/build-fp8-convert.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: FP8 conversions' -e 10m -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago fp8-convert
node corpora/float-formats/report.mjs build/float-formats/fp8-convert-results arm64 fp8-convert
```

### Original kernel benchmark

```sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: float formats' -e 10m -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago
node corpora/float-formats/report.mjs
```

Rates count actual source bytes in one input span. The decoder
buffers use the same output sizes as the dot products' input sizes.
FP4 and BF16 inputs to those decode calls use one-eighth and one-half
as many bytes respectively.

### Initial ARM64 results

M4 Max throughput in MiB/s at `c691d5ce`. FP4 decode reads 128 KiB per call and
BF16 decode reads 512 KiB. The other kernels read 1 MiB per input.
Values give scalar followed by SIMD throughput.

| Runtime | FP4 dot | FP4 decode | BF16 decode | BF16 encode | FP32 dot | FP64 dot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 606 → 8,803 | 329 → 6,658 | 2,497 → 13,411 | 8,063 → 16,186 | 19,352 → 22,120 | 22,155 → 22,489 |
| JavaScriptCore | 725 → 17,302 | 253 → 7,222 | 3,587 → 19,252 | 7,214 → 23,911 | 19,899 → 21,778 | 21,913 → 21,745 |
| Wago | 542 → 11,874 | 218 → 1,877 | 1,867 → 10,882 | 4,804 → 15,166 | 11,902 → 21,236 | 19,890 → 21,983 |

[Both buffer sizes](results/arm64.jsonl), [raw samples and host snapshot](results/arm64.tar.gz).

### SIMD-free FP4 and BF16 decoding

The FP4 decoder uses a packed byte lookup and widens two nibbles per
output store. The BF16 decoder widens two words together and sets the
quiet bit using one packed carry test. Both retain a single-value tail.
The following M4 Max rates compare two SIMD-free builds directly.

| Runtime | FP4, prior → SWAR (MiB/s) | BF16, prior → SWAR (MiB/s) |
| --- | ---: | ---: |
| V8 | 266 → 750 | 2,468 → 7,373 |
| JavaScriptCore | 258 → 999 | 3,679 → 7,564 |
| Wago | 221 → 576 | 1,849 → 5,457 |

The table uses 128 KiB of FP4 and 512 KiB of BF16 input. The proof
also covers 8 KiB of FP4 and 32 KiB of BF16.
[Paired rates](results/arm64-swar.jsonl), [raw samples](results/arm64-swar.tar.gz).

```sh
npm run test:float
sh corpora/float-formats/build-decode.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: packed float decoders' -e 10m -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago swar
node corpora/float-formats/report.mjs build/float-formats/swar-results arm64 swar
```

### Packed FP6, FP8, FP16, and BF16 dot products

The SIMD kernels decode four codes in vector lanes before multiplying
and accumulating. The SIMD-free kernels fetch four packed codes per
operand in a word and extract their lanes with shifts. Each kernel
selects the format before entering its hot loop. Both builds retain the
four FP32 partial sums and ordered tail of the previous implementation.
The extra oracle exercises every interchange code through the dot path,
including subnormals, signed zero, infinities, and NaNs.

The comparison builds the old implementation at `513921f0` and the
current implementation with the same AssemblyScript version and
optimization level. It pairs SIMD with SIMD and SIMD-free with
SIMD-free. The packed input fixture has varying signs and mantissas
and finite values in all six formats. Rates count bytes in one packed
input, rounded down to a complete three-byte group for FP6.

#### M4 Max SIMD throughput

Rates are MiB/s of one input at about 1 MiB per call. Each multiplier
compares against the previous SIMD-enabled implementation.

| Dot format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 | 1,119 (11.25×) | 1,471 (14.01×) | 697 (8.51×) |
| FP6 E3M2 | 1,136 (8.72×) | 1,485 (10.60×) | 692 (6.84×) |
| FP8 E4M3FN | 1,374 (4.35×) | 1,890 (6.80×) | 1,018 (6.22×) |
| FP8 E5M2 | 1,329 (3.60×) | 1,772 (5.37×) | 895 (5.27×) |
| FP16 | 2,753 (3.73×) | 3,544 (4.85×) | 1,873 (5.46×) |
| BF16 | 11,355 (9.00×) | 10,283 (6.23×) | 7,641 (17.64×) |

The six-kernel SIMD module shrank from 23,023 to 10,630 bytes.
The SIMD-free module shrank from 22,655 to 14,050 bytes. The host
was on AC power with background VM and desktop activity.

#### M4 Max SIMD-free throughput

The SIMD-free gains at the same input sizes were 1.50× on V8, 1.44×
on JavaScriptCore, and 1.53× on Wago as geometric means across all six
formats. BF16 reached 4,049 MiB/s, 4,234 MiB/s, and 2,424 MiB/s
respectively. Every runtime and format improved at both tested sizes.
[SIMD rates](results/arm64-dot.jsonl), [SIMD-free rates](results/arm64-dot-swar.jsonl),
[raw samples and host snapshots](results/arm64-dot.tar.gz).

#### Reproduce the dot comparison

```sh
npm run test:float
sh corpora/float-formats/build-dot.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: packed float dots' -e 10m -- sh -eu -c '
for profile in dot dot-swar; do
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago "$profile"
  node corpora/float-formats/report.mjs "build/float-formats/$profile-results" arm64 "$profile"
done
'
```

To replay the archive, build the modules, extract the archive into an
empty directory, and pass its `dot-results` or `dot-swar-results`
directory to the corresponding report command.

### Bulk conversion for FP4, FP6, FP8, and FP16

Bulk conversions select the format before entering the loop.
The SIMD encoders round four FP32 values at a time. Integer rounding
handles normal values, and exact power-of-two scaling followed by
ties-to-even rounding handles compact subnormals. FP16 and FP8 narrow
the vector's codes directly into their packed fields. The SIMD decoders
reuse the packed dot product's widening, with quiet NaNs and their
sign and payload preserved in the output. SIMD-free decoders load
four codes into an integer word.

The oracle compares every finite rounding midpoint and its adjacent
FP32 values through the bulk encoders as well as the scalar entry
point. It checks both FP8 overflow modes and checks decoded NaN
payloads by inspecting the actual bits in memory. The tail tests
use valid input or output spans ending at the linear memory boundary.

The paired capture compares conversion revision `e0c993ec` with the
same build mode at `a184ba6f`. It uses a deterministic FP32 fixture with varying signs,
exponents, and mantissas. Decoders interpret those bytes as the
encoded input. Throughput counts the source bytes of each operation.

```sh
npm run test:float
sh corpora/float-formats/build-convert.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: packed float conversions' -e 10m -- sh -eu -c '
for profile in convert convert-swar; do
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago "$profile"
  node corpora/float-formats/report.mjs "build/float-formats/$profile-results" arm64 "$profile"
done
'
```

At the larger size on M4 Max, geometric-mean gains across the
11 conversions were 5.09× on V8, 6.51× on JavaScriptCore, and 5.06×
on Wago for SIMD. SIMD-free gains were 1.15×, 1.12×, and 1.17×.
Some small FP6 and FP8 SIMD-free decode cases regressed by up to 7%.

| SIMD operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP4 encode | 7,754 | 10,281 | 6,772 |
| FP8 E4M3FN encode | 8,069 | 11,344 | 6,677 |
| FP16 encode | 8,440 | 11,853 | 8,106 |
| FP16 decode | 4,352 | 6,242 | 4,376 |

The table gives MiB/s of source bytes at 1 MiB of FP32 per call.
The FP16 decoder reads 512 KiB and produces 1 MiB of FP32. The M4
was on AC power with active background processes.
[All SIMD rates](results/arm64-convert.jsonl), [all SIMD-free rates](results/arm64-convert-swar.jsonl),
[raw samples](results/arm64-convert.tar.gz).

#### Packing 16 FP4 or FP8 outputs per store

The SIMD encoder narrows four groups of FP32 results together.
It stores 16 FP8 codes as a vector, or combines the FP4 nibbles
in little-endian order and stores eight packed bytes. FP4, FP6, and
FP8 also use one unsigned minimum to implement the overflow rule.
The encoder checks bounds and disjointness before batching. The
four-value loop handles short and potentially trapping calls in
the original order. The conformance suite checks the stored prefix
when a subsequent load traps, alongside the rounding and bit-packing
oracles.

The paired capture compares `8ffb2216` against `75df5b7d` at the same
SIMD setting. At 1 MiB, rates are FP32 input MiB/s.

| Conversion | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP4 E2M1 | 8,300 (1.05×) | 12,227 (1.11×) | 7,994 (1.18×) |
| FP6 E2M3 | 8,747 (1.07×) | 11,784 (1.05×) | 7,208 (1.06×) |
| FP6 E3M2 | 8,511 (1.07×) | 11,675 (1.04×) | 6,794 (1.06×) |
| FP8 E4M3 | 8,969 (1.08×) | 13,749 (1.08×) | 8,754 (1.26×) |
| FP8 E5M2 | 9,107 (1.10×) | 13,420 (1.06×) | 8,866 (1.29×) |

The capture ran on an M4 Max on AC power with a background VM.
Across both sizes, the five encoder gains ranged from 4% to 29%.
Control cases varied from 0.93× to 1.02×.
[Raw samples, verified summary, and host snapshot](results/arm64-convert-packed.tar.gz).

```sh
sh corpora/float-formats/build-convert.sh convert-packed
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: packed compact encoders' -e 10m -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago convert-packed
node corpora/float-formats/report.mjs build/float-formats/convert-packed-results arm64 convert-packed
```

#### FP6 SIMD rounding with GP packing

The FP6 encoder rounds 16 inputs in SIMD and shuffles their compact
codes into two 64-bit words. It packs adjacent 6-bit fields in GP
registers and writes exactly 12 bytes. This replaces four vector-to-GP
lane extracts per four codes with one extract per eight codes.
The fast path checks bounds and disjointness before batching. The
ordinary loop keeps the original two-byte write before a possible
trap on the third byte. The conformance suite verifies that partial
write, the complete packed bytes, and the zero-padded tails.

The capture compares `88a43839` against `64227bfd` on an M4 Max on
AC power with a background VM. Rates are FP32 input MiB/s at 1 MiB.

| Encoding | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| E2M3 | 9,260 (1.12×) | 13,961 (1.18×) | 8,034 (1.09×) |
| E3M2 | 9,235 (1.11×) | 13,600 (1.16×) | 8,036 (1.09×) |

At 64 KiB the gains were 10% on V8, 17–20% on JavaScriptCore, and
7–8% on Wago. The dot and multiply variants packed entirely in
SIMD. They ranged from 0.84× to 1.02× the prior encoder across the
three runtimes and two sizes. The SIMD and GP version is the default.
[Samples, verified summaries, and host snapshots](results/arm64-convert-fp6.tar.gz).

```sh
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
for profile in convert-fp6 convert-fp6-mul convert-fp6-words; do
  sh corpora/float-formats/build-convert.sh "$profile"
done
atock -t bench -d 'as-simd: FP6 encoding schedules' -e 10m -- sh -eu -c '
  root=$1
  for profile in convert-fp6 convert-fp6-mul convert-fp6-words; do
    sh corpora/float-formats/measure.sh "$root/wago-build/wago" "$profile"
    node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
  done
' sh "$root"
```

#### SIMD-free FP4, FP6, and FP8 rounding

The encoder computes normal rounding in integer registers and
subnormal rounding with an independent binary32 addition. The
addend has a binary32 spacing equal to one unit of the target
subnormal grid. The final selection preserves signed zero, overflow
policy, and the format's NaN code. Normal rounding rebiases the
exponent in the same addition that applies the rounding constant.

At 1 MiB on M4 Max, these are FP32 input MiB/s against `569e3375`
with Wasm SIMD disabled in both modules. Check out `e93248b6`
to rebuild the modules from this capture.

| Format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP4 E2M1 | 5,597 (2.92×) | 5,678 (2.33×) | 4,103 (2.03×) |
| FP6 E2M3 | 5,244 (2.60×) | 5,488 (2.27×) | 3,952 (2.09×) |
| FP6 E3M2 | 5,254 (2.94×) | 5,491 (2.94×) | 3,879 (2.40×) |
| FP8 E4M3 | 5,260 (4.75×) | 5,498 (5.08×) | 4,078 (4.09×) |
| FP8 E5M2 | 5,261 (2.38×) | 5,595 (2.88×) | 4,151 (2.66×) |

Both input sizes repeat the same fixture. With 64 KiB inputs, E4M3
gained 49–52%. The new loop removes input-dependent rounding
branches at both sizes. At 64 KiB the standalone
E2M3 case lost 2.4% on JavaScriptCore, and some MXFP4 and MXFP6
cases lost up to 16%. The capture ran on AC power with background
VM activity. [Samples, verified rates, and host snapshots](results/arm64-compact-swar-rounding.tar.gz).

```sh
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
sh corpora/float-formats/build-convert.sh convert-compact-swar
sh corpora/float-formats/build-mx-encode.sh compact-swar
atock -t bench -d 'as-simd: SIMD-free compact rounding' -e 10m -- sh -eu -c '
  root=$1
  for profile in convert-compact-swar mx-encode-compact-swar; do
    sh corpora/float-formats/measure.sh "$root/wago-build/wago" "$profile"
    node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
  done
' sh "$root"
```

#### Skipping per-value special cases in finite MX blocks

For a valid, disjoint block, the scale scan establishes that its
inputs are finite. Its reciprocal scale also bounds the rounded
inputs far below binary32 overflow. The SIMD-free encoder reuses
those facts to remove the per-value NaN selection. If a store could
overwrite an unread input, or the spans could trap, it uses the
general conversion. The overlap regression case deliberately writes
a scale byte into a future source value and changes it into a NaN.

The table shows 1 MiB FP32 input rates in MiB/s and speedups against
`569e3375` on M4 Max. Both modules were validated with SIMD disabled.

| Format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| MXFP4 E2M1 | 3,181 (1.66×) | 2,763 (1.50×) | 2,452 (1.84×) |
| MXFP6 E2M3 | 3,116 (1.71×) | 2,728 (1.53×) | 2,382 (1.71×) |
| MXFP6 E3M2 | 3,080 (3.08×) | 2,687 (2.59×) | 2,379 (2.60×) |
| MXFP8 E4M3 | 3,145 (1.20×) | 2,660 (1.24×) | 2,460 (1.33×) |
| MXFP8 E5M2 | 3,149 (1.07×) | 2,726 (1.05×) | 2,473 (1.20×) |

At 64 KiB, MXFP6 E2M3 still measured 4% slower on V8 and 6% slower
on JavaScriptCore than the original encoder. The previous branchless
trial lost 16% and 11% respectively. Wago improved on every format at
both sizes in the final capture. The host was on AC power with
background VM activity. [Samples, verified rates, and host snapshot](results/arm64-mx-finite-swar.tar.gz).

```sh
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
sh corpora/float-formats/build-mx-encode.sh finite-swar
atock -t bench -d 'as-simd: finite scalar MX rounding' -e 10m -- \
  sh corpora/float-formats/measure.sh "$root/wago-build/wago" mx-encode-finite-swar
node corpora/float-formats/report.mjs "$root/mx-encode-finite-swar-results" arm64 mx-encode-finite-swar
```

#### SIMD-free FP6 and FP8 lookup decoding

FP6 and FP8 values fit in the upper half of an FP32 word. The
SIMD-free decoder loads those bits from four magnitude tables
totaling 640 bytes, restores the lane signs, and writes two FP32
results per store. Infinity encodings and quiet NaN payloads use
the same bits as the scalar decoder. The SIMD benchmark module
remains byte-identical to the bulk conversion capture.

The phase-matched comparison uses the grouped scalar decoder from
`cdafac45` and pins the input buffer phase at zero. Its build
validates SIMD-free WebAssembly before timing.

At the larger size, the four-format geometric mean improved 3.20×
on V8, 3.77× on JavaScriptCore, and 3.26× on Wago. Every runtime and
format improved at both sizes. M4 Max rates below are MiB/s of
encoded input, with the paired improvements in parentheses.

| Decode format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 | 1,377 (4.33×) | 1,728 (5.31×) | 1,064 (3.93×) |
| FP6 E3M2 | 1,375 (3.25×) | 1,682 (3.87×) | 1,078 (3.21×) |
| FP8 E4M3FN | 1,941 (2.92×) | 2,328 (3.36×) | 1,475 (3.26×) |
| FP8 E5M2 | 1,923 (2.55×) | 2,433 (2.92×) | 1,409 (2.75×) |

FP6 reads 192 KiB, and FP8 reads 256 KiB per call. The lookup
benchmark module grew from 9,201 to 10,155 bytes.
[Paired rates](results/arm64-lookup.jsonl), [raw samples and host snapshot](results/arm64-lookup.tar.gz).

```sh
npm run test:float
sh corpora/float-formats/build-convert.sh lookup
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: packed float lookup' -e 10m -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago lookup
node corpora/float-formats/report.mjs build/float-formats/lookup-results arm64 lookup
```

## OCP microscaling blocks

`encodeMX`, `decodeMX`, and `dotMX` handle the five floating-point
MX formats. Each block has 32 elements in E2M1, E2M3, E3M2, E4M3FN,
or E5M2. Use `mxBlockBytes(format)` bytes of packed elements and
one UE8M0 scale byte per block in separate buffers. `decodeUE8M0`
uses the MX 1.1 name, with `decodeE8M0` also available under the MX 1.0
name. `encodeMX` uses an exponent adjustment
of zero. OCP MX 1.1 §6.3 allows implementations to choose an optional
exponent adjustment. `encodeMXAdjusted` doubles the scale when rounding
the block maximum to the element precision would carry into the next
exponent or into E4M3's reserved top significand. This can prevent
clipping at the cost of a coarser grid for smaller values. Both use
scale one for an all-zero block and scale
`0xff` when any input is NaN or infinity. The APIs take a block
count. Zero-pad a partial final block before encoding, and keep
the source and destination spans disjoint.
[OCP MX 1.1, §§5–6](https://www.opencompute.org/documents/ocp-microxcaling-mx-specification-v1-1-0/).

```ts
import { FloatFormat, encodeMX, dotMX } from "as-simd/assembly/float";

export function quantizedScore(
  packedA: usize, scalesA: usize, fp32A: usize,
  packedB: usize, scalesB: usize, fp32B: usize, blocks: usize,
): f32 {
  encodeMX(packedA, scalesA, fp32A, blocks, FloatFormat.E2M1);
  encodeMX(packedB, scalesB, fp32B, blocks, FloatFormat.E4M3FN);
  return dotMX(packedA, scalesA, packedB, scalesB, blocks, FloatFormat.E2M1, FloatFormat.E4M3FN);
}
```

`decodeUE8M0` returns the scale as FP32. Code 0 represents
2⁻¹²⁷, code 127 represents unity, and code 255 represents NaN.
The quantizer chooses the power-of-two scale from the largest
absolute finite value and the largest element exponent, clamps
the scale to UE8M0's range, then quantizes with ties-to-even rounding
and finite saturation. An all-zero block uses unity and preserves
the zero signs. A block containing a non-finite input uses scale
255 and zero element bytes. A decoded NaN-scale block yields 32
quiet NaNs. A decoded finite value that exceeds FP32 range yields
signed infinity.

`dotMX` fixes the internal precision and order that OCP MX 1.1 §6.1
leaves to the implementation. It uses an exact integer reduction within
MXFP4 pairs and four FP32 partial sums for all other pairs. The two scales combine
as an FP64 power of two. Scaled block products accumulate in FP64,
and the final result rounds to FP32. This keeps scale combinations
and intermediate block products outside FP32 range from overflowing
before the block sum. A NaN scale produces a quiet NaN result.

The MX oracle checks all UE8M0 codes, every element encoding at every
scale, signed-zero and non-finite quantization, adjustment ties and adjacent
FP32 inputs at every normal exponent, cancellation at the largest scales,
signed overflow, and all 25 format pairs.

```sh
npm run test:float
sh corpora/float-formats/build-mx.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: MX floating-point kernels' -e 10m -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago mx
node corpora/float-formats/report.mjs build/float-formats/mx-results arm64 mx
```

### M4 Max MX throughput

Rates count source MiB/s at the larger buffer setting. Dot rates
count the first operand's packed elements and scale bytes. The mixed
dot has an MXFP4 first operand and an MXFP8 E4M3FN second operand.
Multipliers compare SIMD with the SIMD-free build of the same
program and summation order.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| MXFP4 dot | 6,687 (10.45×) | 10,942 (15.22×) | 6,713 (12.25×) |
| MXFP8 E4M3FN dot | 1,367 (8.29×) | 1,853 (11.44×) | 1,495 (9.87×) |
| Mixed MXFP4/MXFP8 dot | 748 (5.07×) | 983 (6.83×) | 752 (6.33×) |
| FP32 to MXFP4 | 6,178 (3.02×) | 6,670 (3.59×) | 3,675 (2.22×) |
| MXFP4 to FP32 | 3,705 (5.84×) | 3,716 (5.13×) | 1,550 (3.25×) |

The host was on AC power with background VM and desktop activity.
[Rates for both buffer sizes](results/arm64-mx.jsonl),
[raw samples and host snapshot](results/arm64-mx.tar.gz).

### Wider loads for compact floating-point dot products

The SIMD dot loop reads eight packed FP4, FP6, or FP8 codes per operand.
For FP6, a byte shuffle and halfword multiply align the overlapping
six-bit fields before a common right shift. For FP4, FP6, and E4M3,
one exact FP32 power-of-two multiply applies the exponent bias for both
normal and subnormal encodings. E4M3 still selects its reserved NaN
code separately. The loop adds each four-lane product in its original
order, including in mixed-format MX blocks.

The M4 Max rates below are MiB/s of the first operand, including scale
bytes for MX. The roughly 1 MiB buffer setting uses the same inputs and
SIMD build mode as revision `f9e54b93`.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 dot | 1,641 (1.43×) | 2,153 (1.44×) | 1,315 (1.37×) |
| FP8 E4M3 dot | 1,964 (1.42×) | 2,780 (1.46×) | 1,911 (1.41×) |
| MXFP4 / MXFP8 dot | 1,035 (1.39×) | 1,431 (1.42×) | 1,064 (1.38×) |
| MXFP6 / MXFP8 dot | 1,545 (1.41×) | 2,081 (1.42×) | 1,496 (1.32×) |
| MXFP4 / MXFP6 dot | 1,090 (1.39×) | 1,441 (1.40×) | 975 (1.28×) |

All seven measured kernels improved at both sizes. The oracle covers
all element encodings, four- and eight-value inputs ending at the
memory boundary, and all 25 MX format pairs with either operand at that
boundary. The M4 ran on AC with virtualization and indexing in the
background. [Both sizes](results/arm64-compact-dots.jsonl),
[raw samples and module hashes](results/arm64-compact-dots.tar.gz).

```sh
npm run test:float
root=build/float-formats
sh corpora/float-formats/build-compact-dots.sh
sh corpora/json-as/digit-runs/build-wago.sh "$root/compact-dots-wago"
atock -t bench -d 'as-simd: compact SIMD dot throughput' -e 10m -- \
  sh corpora/float-formats/measure.sh "$root/compact-dots-wago/wago" compact-dots
node corpora/float-formats/report.mjs "$root/compact-dots-results" arm64 compact-dots
```

Extract the archive and pass its `compact-dots-results` directory to
the reporter to replay the measured rates.

### Preparing eight compact dot lanes before widening

The SIMD dot kernels prepare the signs, exponents, and fractions for
eight codes in halfword lanes. They then widen each half to FP32 and
apply an exact power-of-two scale. E4M3's reserved NaN and E5M2's
infinities and NaNs are selected before widening. The dot kernels keep
separate FP32 multiply and add operations and the previous reduction
order. The exact oracle covers every pair of codes in each FP6 and FP8
format, with each test product in the upper half of the SIMD batch.

These rates use the roughly 1 MiB buffer setting on Apple M4 Max. Each
cell gives the new rate in MiB/s of the first operand and the speedup
over the previous as-simd SIMD implementation. The machine was on AC
with virtualization and Spotlight indexing active.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 dot | 1,928 (1.21×) | 2,408 (1.16×) | 1,372 (1.10×) |
| FP6 E3M2 dot | 1,953 (1.22×) | 2,428 (1.15×) | 1,364 (1.09×) |
| FP8 E4M3 dot | 2,716 (1.40×) | 3,536 (1.29×) | 2,383 (1.25×) |
| FP8 E5M2 dot | 2,607 (1.43×) | 3,308 (1.33×) | 2,425 (1.52×) |
| MXFP8 dot | 2,656 (1.39×) | 3,372 (1.27×) | 2,875 (1.32×) |
| MXFP4 / MXFP8 dot | 1,317 (1.29×) | 1,686 (1.24×) | 1,305 (1.25×) |
| MXFP6 / MXFP8 dot | 1,566 (1.16×) | 2,477 (1.21×) | 1,797 (1.23×) |
| MXFP4 / MXFP6 dot | 1,280 (1.19×) | 1,664 (1.17×) | 1,119 (1.15×) |

The same preparation with grouped decode stores stays experimental
behind `AS_SIMD_COMPACT_GROUP_DECODE=1`. At the larger setting, decode
throughput fell 14–32% in V8 and 21–38% in Wago. In JavaScriptCore, E2M3
was effectively flat and the slowest conversion fell 33%. The
experimental path also has exact NaN-bit and partial-write trap checks.
[Dot-only results](results/arm64-prepared-compact.jsonl),
[dot-only raw samples](results/arm64-prepared-compact.tar.gz),
[grouped decode results](results/arm64-prepared-grouped.jsonl),
[grouped decode raw samples](results/arm64-prepared-grouped.tar.gz).

```sh
root=build/float-formats
suite=prepared-compact
sh corpora/float-formats/build-prepared-compact.sh "$suite"
sh corpora/json-as/digit-runs/build-wago.sh "$root/prepared-compact-runner"
atock -t bench -d 'as-simd: compact SIMD dot throughput' -e 10m -- \
  sh corpora/float-formats/measure.sh "$root/prepared-compact-runner/wago" "$suite"
node corpora/float-formats/report.mjs "$root/$suite-results" arm64 "$suite"
```

Use `suite=prepared-grouped` for the grouped decode experiment. To replay
either capture, extract the corresponding archive and give the
reporter the extracted results directory.

### Widen and scale in one pass

`decodeMX` now multiplies the widened values by the shared UE8M0
scale in registers before writing FP32. The old two-pass decoder
remains the fallback for overlapping or potentially trapping spans,
where the first pass's unscaled writes can be observed. Unit and NaN
scales have their own direct paths. E5M2 also uses the binary16 SIMD
widening arithmetic, with its two fraction bits in the high part of
the binary16 significand.

The oracle checks every UE8M0 scale against every element encoding
in all five MX floating-point formats. It also checks the output
prefix before a memory trap and compares overlapping buffers with
the original two-pass evaluation.

M4 Max measurements below are MiB/s of packed input, including scale
bytes, for a 1 MiB FP32 destination. Each cell gives the SIMD and
SIMD-free rates. The finite fixture uses non-unit scales. The
baseline is the same build mode at `f907a131`.

| Format | V8 SIMD / SWAR | JavaScriptCore SIMD / SWAR | Wago SIMD / SWAR |
| --- | ---: | ---: | ---: |
| E2M1 | 4,884 / 772 | 5,165 / 787 | 1,539 / 548 |
| E2M3 | 2,311 / 1,882 | 2,295 / 1,874 | 1,553 / 1,321 |
| E3M2 | 2,229 / 1,893 | 2,438 / 1,904 | 1,522 / 1,294 |
| E4M3FN | 2,800 / 2,689 | 2,825 / 2,701 | 2,224 / 1,809 |
| E5M2 | 2,781 / 2,645 | 2,781 / 2,688 | 2,194 / 1,895 |

Across both buffer sizes, SIMD was 1.19–1.86× as fast as the
previous implementation, and SIMD-free decoding was 1.18–2.20×.
At the larger size SIMD E5M2 gained 21% on JavaScriptCore, 37%
on V8, and 68% on Wago. The host ran on AC with a background VM
and indexing. [SIMD rates](results/arm64-mx-decode-simd.jsonl),
[SIMD-free rates](results/arm64-mx-decode-swar.jsonl),
[raw samples and module hashes](results/arm64-mx-decode.tar.gz).

```sh
npm run test:float
root=build/float-formats
sh corpora/float-formats/build-mx-decode.sh
sh corpora/json-as/digit-runs/build-wago.sh "$root/mx-decode-wago"
atock -t bench -d 'as-simd: MX decoding throughput' -e 10m -- sh -eu -c '
root=build/float-formats
for profile in mx-decode-simd mx-decode-swar; do
  sh corpora/float-formats/measure.sh "$root/mx-decode-wago/wago" "$profile"
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
'
```

Extract the archive and pass each extracted results directory to the
reporter to replay the measurements.

### Reading each FP32 block once during quantization

With SIMD enabled, the encoder loads a block's 32 input values once.
It finds the largest magnitude while holding the values in vector
locals, then uses the reciprocal scale to round and pack those lanes.
Adjacent FP4 and FP6 codes are combined in pairs before the store.
The earlier encoder still handles unchecked or overlapping spans so
callers observe the same writes before a trap.

Compact subnormals round with one FP32 addition at a bias whose
spacing equals the destination grid. The SIMD path uses this for
FP4, FP6, and FP8. The SIMD-free path uses it for FP4 and FP6.
Tests cover both sides of ties after block scaling, including when
the FP32 inputs are subnormal, as well as sign, saturation, and
non-finite inputs.

At 1 MiB on M4 Max, rates are FP32 input MiB/s. Multipliers compare
`17a894ae` with the same build mode at `64cea213`.

| Format and build | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| MXFP4, SIMD | 6,200 (1.03×) | 7,655 (1.17×) | 4,987 (1.36×) |
| MXFP6 E2M3, SIMD | 5,798 (0.97×) | 7,214 (1.10×) | 4,698 (1.28×) |
| MXFP8 E5M2, SIMD | 6,320 (1.08×) | 8,211 (1.24×) | 5,181 (1.36×) |
| MXFP4, SIMD-free | 1,739 (1.51×) | 1,567 (1.55×) | 1,405 (1.48×) |
| MXFP6 E2M3, SIMD-free | 1,568 (1.81×) | 1,525 (1.91×) | 1,348 (1.81×) |

SIMD-free MXFP8 retained byte-identical Wasm function bodies for both
formats. Its measured rates varied across the capture. The M4 was on
AC with an active VM and background builds.
[All SIMD rates](results/arm64-mx-encode-simd.jsonl),
[all SIMD-free rates](results/arm64-mx-encode-swar.jsonl),
[raw samples and module hashes](results/arm64-mx-encode.tar.gz).

```sh
npm run test:float
root=build/float-formats
sh corpora/float-formats/build-mx-encode.sh
sh corpora/json-as/digit-runs/build-wago.sh "$root/mx-encode-wago"
atock -t bench -d 'as-simd: MX encoding throughput' -e 10m -- sh -eu -c '
root=build/float-formats
for profile in mx-encode-simd mx-encode-swar; do
  sh corpora/float-formats/measure.sh "$root/mx-encode-wago/wago" "$profile"
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
'
```

Extract the archive and point the reporter at each extracted results
directory to replay the measurements.

#### Reusing the MX block scan during SIMD encoding

The SIMD encoder holds the 32 input values in vectors while it selects
the block scale. If any input is nonfinite, it writes the NaN scale
and a zero payload. Otherwise, the selected scale bounds the scaled
values, so all eight four-lane conversions can omit their NaN checks.
The sequential path still classifies each scaled value because an
overlapping output can modify an input after the scan.

`sh corpora/float-formats/build-mx-encode.sh finite-simd` builds the
five MX floating-point encoders from `97927fe0` and the current source.
The paired Wasm modules are 21,054 and 19,374 bytes, with 40 fewer
`i32x4.gt_u` instructions and 40 fewer `v128.bitselect` instructions
across the five encoders. The MX oracle checks the optimized path in
both scaling modes, including NaN and infinity in every lane.

#### Packing sixteen codes per MX store group

The MX encoder uses the same packing code as the standalone compact
converters. Rounding stays in SIMD, and MXFP6 transfers eight codes
at a time to GP registers for bit packing. The encoder forms each
block's reciprocal scale directly from its binary32 exponent bits. Full-span
bounds and overlap checks preserve the original write order for calls
that could trap. The reference checks both scaling policies, including
blocks containing the largest finite binary32 value in each lane
position of the horizontal reduction.

At 1 MiB, these are FP32 input MiB/s on M4 Max against `88a43839`
at the same SIMD setting.

| Encoding | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| MXFP4 E2M1 | 6,765 (1.03×) | 8,472 (1.01×) | 6,365 (1.18×) |
| MXFP6 E2M3 | 7,213 (1.20×) | 8,953 (1.15×) | 6,236 (1.24×) |
| MXFP6 E3M2 | 7,286 (1.17×) | 9,099 (1.16×) | 6,226 (1.27×) |
| MXFP8 E4M3 | 7,272 (1.09×) | 9,022 (1.03×) | 6,928 (1.21×) |
| MXFP8 E5M2 | 7,155 (1.08×) | 9,037 (1.03×) | 6,682 (1.18×) |

The MXFP6 gains held at 64 KiB. The alternative vector-only maximum
reduction gave back part of the Wago gain, so the default reduces
the four lane maxima in GP registers. The host ran on AC power with
background VM activity. The report verifies both module orders and
the input and module hashes.
[Samples, rates, and host snapshots](results/arm64-mx-encode-batch.tar.gz).

```sh
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
for mode in batch reduce; do
  sh corpora/float-formats/build-mx-encode.sh "$mode"
done
atock -t bench -d 'as-simd: MX packing and scale reduction' -e 10m -- sh -eu -c '
  root=$1
  for mode in batch reduce; do
    profile="mx-encode-$mode"
    sh corpora/float-formats/measure.sh "$root/wago-build/wago" "$profile"
    node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
  done
' sh "$root"
```

### Packed product lookup for SIMD-free FP4 dots

The SIMD-free E2M1 dot packs pairs of input nibbles into byte indices.
A 512-byte signed product table gives each product in quarter units.
Independent 32-bit accumulators sum bounded groups before contributing
to the exact 64-bit total. The dot converts that total to FP32 once.
MXFP4 reuses the same product lookup for each 32-element block and
applies the shared scales in its existing FP64 reduction.

At about 1 MiB per operand on M4 Max, throughput in MiB/s was:

| Runtime | Kernel | Previous SIMD-free | Packed lookup | Native SIMD |
| --- | --- | ---: | ---: | ---: |
| V8 | FP4 | 617 | 2,424 (3.93×) | 9,006 |
| V8 | MXFP4 | 578 | 2,544 (4.40×) | 6,852 |
| JavaScriptCore | FP4 | 712 | 2,486 (3.49×) | 17,487 |
| JavaScriptCore | MXFP4 | 723 | 1,759 (2.43×) | 11,366 |
| Wago | FP4 | 544 | 2,207 (4.06×) | 12,633 |
| Wago | MXFP4 | 533 | 1,860 (3.49×) | 6,992 |

The previous SIMD-free build is revision `17a894ae`. The native SIMD
rates come from separate matched pairs. The oracle covers every
input-code pair, exact tails at the memory boundary, and positive
and negative dot products whose unscaled sum exceeds signed 32-bit
range. The M4 ran on AC with background virtualization and desktop
activity. [Both SIMD-free sizes](results/arm64-fp4-dot.jsonl),
[native SIMD comparison](results/arm64-fp4-dot-simd.jsonl),
[raw samples and module hashes](results/arm64-fp4-dot.tar.gz).

```sh
npm run test:float
root=build/float-formats
sh corpora/float-formats/build-fp4-dot.sh
sh corpora/json-as/digit-runs/build-wago.sh "$root/fp4-dot-wago"
atock -t bench -d 'as-simd: FP4 packed dot throughput' -e 10m -- sh -eu -c '
root=build/float-formats
for profile in fp4-dot fp4-dot-simd; do
  sh corpora/float-formats/measure.sh "$root/fp4-dot-wago/wago" "$profile"
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
'
```

Extract the archive and direct the reporter to the two extracted
`*-results` directories to replay the measurements.

### Exact FP4 products with relaxed SIMD

Enable the experimental path with `--enable relaxed-simd --use AS_SIMD_FP4_RELAXED=1`.
It moves the right-hand sign into the left operand before converting each
nibble to an integer. The right operand is always between 0 and 12. Every
adjacent product pair fits within ±288, so the relaxed instruction makes
the same integer calculation on every compliant runtime. This preserves
the exact E2M1 dot and the existing MX accumulation order. The standard
SIMD and SWAR schedules remain the default. [WebAssembly relaxed integer dot semantics](https://github.com/WebAssembly/relaxed-simd/blob/main/proposals/relaxed-simd/Overview.md#relaxed-integer-dot-product).

The transform can also build this instruction sequence from ordinary
SIMD. It recognizes the widening products, adjacent sums and vector
accumulator. The optimizer proves the byte weights are below 128 from a
constant, a mask, a minimum, or a lookup into a bounded table. It checks
all assignments before trusting a local table. Build with
`--enable relaxed-simd --use AS_SIMD_FP4_RELAXED=2 --transform ./transform`
and `AS_SIMD_BYTE_DOT=1` to exercise this path in the FP4 corpus.
The V8 ARM64 profile enables lookup-based fusion for relaxed SIMD builds.
The Wago profile requires the explicit override for lookup weights.

The M4 Max 1 MiB screen produced the following per-operand MiB/s.
Each column uses its own paired module comparison.

| Runtime | Kernel | Standard SIMD → handwritten relaxed | Handwritten relaxed → automatic |
| --- | --- | ---: | ---: |
| V8 | FP4 | 8,866 → 10,182 | 9,951 → 10,029 |
| V8 | MXFP4 | 6,753 → 7,614 | 7,429 → 7,374 |
| Wago | FP4 | 12,612 → 7,776 | 7,597 → 9,158 |
| Wago | MXFP4 | 6,885 → 5,504 | 5,469 → 5,478 |

The independent-accumulator experiment (`AS_SIMD_SPLIT_BYTE_DOTS=1`)
replaces the single loop-carried accumulator with two and merges their
32-bit lane sums after the loop. At 1 MiB, automatic FP4 went from
10,349 to 10,759 MiB/s on V8 and from 9,171 to 7,662 MiB/s on Wago.
It remains opt-in. The M4 ran on AC with background VM and media
analysis activity. The split capture also recorded compiler activity.
[Standard versus relaxed](results/arm64-fp4-dot-relaxed.jsonl),
[handwritten versus automatic](results/arm64-fp4-dot-auto.jsonl),
[split accumulators](results/arm64-fp4-dot-split.jsonl),
[raw samples and capture hashes](results/arm64-fp4-dot-automatic.tar.gz).

`npm run test:float` runs both relaxed implementations through the full
FP4 and MX checks on V8. The Wago checker above tests the same binaries.
`build-fp4-dot.sh` builds three paired comparisons for V8 and Wago.
Use `fp4-dot-relaxed` with the measurement and report commands to
compare handwritten relaxed SIMD with standard SIMD. Use
`fp4-dot-auto` to compare the optimizer output with handwritten
relaxed SIMD. Use `fp4-dot-split` to compare the two automatic loop
schedules. The build verifies that both automatic kernels emit
accumulating byte dots.

### Lookup widening for SIMD-free packed dots

The SIMD-free FP6 and FP8 dot products use the same magnitude
tables as bulk decoding. They keep the signs in the packed words and
perform the original FP32 multiplication and four-lane reduction.
MX dots select the tables before the block loop, including when the
two element formats differ. BF16 dot widens its stored bits directly
and lets the FP32 arithmetic quiet NaNs.

The comparison pins buffer phase at zero and compares with the
SIMD-free kernels at `b4bd7ad6`. The standalone packed-dot and MX
SIMD benchmark modules compile byte for byte as before.

```sh
npm run test:float
sh corpora/float-formats/build-dot-lookup.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
atock -t bench -d 'as-simd: packed dot lookups' -e 10m -- sh -eu -c '
for profile in dot-lookup mx-lookup; do
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago "$profile"
  node corpora/float-formats/report.mjs "build/float-formats/$profile-results" arm64 "$profile"
done
'
```

On the M4 Max, the larger-buffer results below give source MiB/s
and speedup over the previous SIMD-free implementation. Dot
throughput counts the first operand. The mixed MX dot uses MXFP4 as
its first operand and MXFP8 E4M3FN as its second operand.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 dot | 1,168 (5.86×) | 1,150 (5.97×) | 965 (5.64×) |
| FP6 E3M2 dot | 1,169 (4.32×) | 1,143 (4.41×) | 968 (4.22×) |
| FP8 E4M3FN dot | 1,809 (4.06×) | 1,694 (4.08×) | 1,422 (3.63×) |
| FP8 E5M2 dot | 1,844 (3.07×) | 1,683 (3.09×) | 1,405 (2.51×) |
| BF16 dot | 7,361 (1.80×) | 7,711 (1.83×) | 4,935 (2.05×) |
| MXFP8 E4M3FN dot | 1,796 (10.82×) | 1,725 (10.53×) | 1,382 (9.25×) |
| Mixed MXFP4/MXFP8 dot | 676 (4.63×) | 720 (5.08×) | 485 (3.97×) |

All 42 comparisons improved across both sizes. The host was on AC
power with background compilation and VM activity.
[Standalone rates](results/arm64-dot-lookup.jsonl),
[MX rates](results/arm64-mx-lookup.jsonl),
[raw samples and host snapshots](results/arm64-dot-lookup.tar.gz).

### Binary16 widening for decode and dot products

The binary16 decoder shifts the magnitude into the binary32 exponent
and fraction fields. Multiplication by the exact binary32 value
(2^{112}) then converts every finite value exactly, including the
half-precision subnormals. Separate integer handling restores the
sign, preserves infinities, and preserves the sign and payload of
quieted NaNs in the decoded output. Dot products retain four FP32
partial sums and their original reduction order.

The oracle checks every 16-bit encoding in standalone decoding,
bulk decoding, and a dot with a multiplicative identity. It also
checks format boundaries, exact partial tails, and all 25 mixed
OCP MX dot pairs in native SIMD and both SIMD-free build modes.

The benchmark uses a reproducible finite binary16 fixture with both
signs, subnormals, and the full finite exponent range. Both module
orders run at phase zero. Rates count packed source bytes for one
operand and compare the same build mode with revision `6ba5fee1`.

```sh
npm run test:float
sh corpora/float-formats/build-fp16.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/fp16-wago-build
atock -t bench -d 'as-simd: binary16 widening throughput' -e 10m -- sh -eu -c '
root=build/float-formats
for profile in fp16-simd fp16-swar; do
  sh corpora/float-formats/measure.sh "$root/fp16-wago-build/wago" "$profile"
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
'
```

At the larger buffer size on M4 Max, the values below are MiB/s of
packed input with speedup over the previous implementation. Decode
reads 512 KiB and dot reads 1 MiB per operand.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| SIMD decode | 6,116 (1.41×) | 8,941 (1.39×) | 6,265 (1.43×) |
| SIMD dot | 3,818 (1.38×) | 5,070 (1.33×) | 3,846 (1.38×) |
| SIMD-free decode | 4,718 (1.75×) | 5,655 (1.98×) | 2,667 (1.36×) |
| SIMD-free dot | 2,379 (1.60×) | 3,024 (2.06×) | 1,607 (1.28×) |

All 24 comparisons improved. The M4 ran on AC power with background
virtualization and indexing. To replay, extract the raw archive and
point the report command at the extracted capture directories.
[SIMD results](results/arm64-fp16-simd.jsonl),
[SIMD-free results](results/arm64-fp16-swar.jsonl),
[raw samples and host snapshots](results/arm64-fp16.tar.gz).

### Binary16 encoding with independent rounding paths

The encoder adds 0.5 to the magnitude of an FP32 value in the
binary16 subnormal range. The FP32 spacing at 0.5 is exactly
`2^-24`, one binary16 subnormal unit. The rounded sum therefore
encodes the correct fraction, including ties to even and a carry
into the smallest normal. The normal path adjusts the exponent
bias and rounds away the low 13 bits. Integer selection restores
signed zeros, clamps overflow to infinity, and emits the
encoder's canonical quiet NaN.

The SIMD-free default computes the FP32 addition and integer
rounding independently, then selects the result. The experiment
also measures an early branch around the subnormal path. Both
schedules compare against the previous encoder at `b5489b87`,
using separate paired runs. The fixture mixes magnitudes across
the subnormal, normal, and overflow ranges and includes signed
zeros, NaNs, infinities, and values around rounding boundaries.

At 1 MiB on M4 Max, rates are FP32 input MiB/s. Multipliers use
the previous encoder in the same build mode.

| Schedule | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| SIMD | 8,982 (1.06×) | 14,047 (1.19×) | 9,576 (1.17×) |
| SIMD-free, early branch | 1,549 (1.26×) | 1,599 (1.40×) | 1,352 (1.37×) |
| SIMD-free, independent rounding | 4,880 (3.91×) | 4,680 (4.14×) | 3,655 (3.63×) |

The independent SIMD-free schedule also gained 1.25–2.77×
at 64 KiB. V8 and JavaScriptCore passed the exhaustive encoding
oracle, including every finite midpoint and its two neighboring
FP32 values. Wago matched the previous encoder on the mixed
fixture in every timed comparison. The M4 ran on AC power
with background VM and desktop activity.

```sh
npm run test:float
root=build/float-formats
sh corpora/float-formats/build-fp16.sh encode
sh corpora/json-as/digit-runs/build-wago.sh "$root/fp16-wago-build"
atock -t bench -d 'as-simd: binary16 encoder schedule comparisons' -e 10m -- sh -eu -c '
root=build/float-formats
for profile in fp16-encode-simd fp16-encode-swar fp16-encode-branch-swar; do
  sh corpora/float-formats/measure.sh "$root/fp16-wago-build/wago" "$profile"
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
'
```

Extract the raw archive and pass the extracted capture directories
to the report command to reproduce the summaries.
[SIMD rates](results/arm64-fp16-encode-simd.jsonl),
[SIMD-free rates](results/arm64-fp16-encode-swar.jsonl),
[conditional scalar rates](results/arm64-fp16-encode-branch-swar.jsonl),
[raw samples and host snapshots](results/arm64-fp16-encode.tar.gz).

### Paired FP4 lookups and SIMD accumulator batching

For SIMD-free E2M1 and MXFP4 dots, `AS_SIMD_FP4_TABLE=compact` lets the
transform combine two signed products in one table lookup. It moves
each right-hand sign to its corresponding left nibble and drops the
two redundant sign bits from the table index. The signed result still
represents units of one quarter. `AS_SIMD_FP4_TABLE=direct` indexes all
packed byte pairs with fewer instructions. Their static tables take
32 KiB and 128 KiB respectively. Both are opt-in. The transform checks
the library's dot routines before substituting the lookup.

The SIMD-free ARM64 speed profiles also select a 64 KiB lookup by
default. It folds one sign into the left byte and keeps the remaining
index contiguous. [64 KiB and radix schedule results](fp4-table-schedules.md).

Standard SIMD now batches 32 vectors before widening their accumulated
halfwords on the ARM64 JavaScriptCore and Wago speed profiles. At most
four products of magnitude 144 contribute to a halfword per vector, so
the partial sum fits in signed 16 bits. The FP4 result still rounds
once to FP32. MXFP4 keeps its existing block boundaries and FP64
reduction order. Use `AS_SIMD_FP4_BATCH=0` in the transform environment
to select its control. Builds without the transform can test batching
with `--use AS_SIMD_FP4_BATCH=1`, or use `=2` for two narrower
accumulator chains.

These are 1 MiB per-operand MiB/s on M4 Max. Each arrow is a
paired comparison with the same transform profile.

| Engine | SIMD-free FP4 | SIMD-free MXFP4 | Standard SIMD FP4 |
| --- | ---: | ---: | ---: |
| V8 | 2,427 → 2,819 | 2,528 → 3,053 | Default schedule |
| JavaScriptCore | 2,506 → 2,959 | 1,667 → 2,408 | 17,208 → 18,492 |
| Wago | 2,241 → 2,673 | 1,810 → 2,757 | 14,094 → 14,878 |

At 1 MiB the handwritten direct lookup improved on its smaller-table
control by 17–30% for FP4 and 27–84% for MXFP4. In the automatic
compact MXFP4 comparison, JavaScriptCore gained 77% in forward
order and 18% in reverse order. The capture ran on AC with a
background VM and indexing. All rates count one input operand.
[Automatic lookup](results/arm64-fp4-pairs-auto.jsonl) ·
[Automatic SIMD](results/arm64-fp4-batch-auto.jsonl) ·
[All raw samples](results/arm64-fp4-schedules.tar.gz)

The suite checks all 65,536 packed byte pairs, exact reads at the end
of memory, long positive and negative accumulations, and all 25 MX
format combinations. The timing fixtures use separate scales and
element bytes for each operand. Scale bytes stay finite and close to
one, and the elements span all FP4 codes.

```sh
npm run build:transform
sh corpora/float-formats/build-fp4-pairs.sh
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/fp4-dot-wago"
atock -t bench -d 'as-simd: FP4 schedules' -e 4m -- sh -eu -c '
root=build/float-formats
for profile in fp4-pairs-compact fp4-pairs-direct fp4-batch-1 fp4-batch-2 fp4-pairs-auto fp4-batch-auto; do
  sh corpora/float-formats/measure.sh "$root/fp4-dot-wago/wago" "$profile"
done'
for profile in fp4-pairs-compact fp4-pairs-direct fp4-batch-1 fp4-batch-2 fp4-pairs-auto fp4-batch-auto; do
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
```

### Folding the MXFP4 block scale

The ARM64 speed profiles fold the quarter-unit adjustment into the
shared exponent. V8 and Wago use direct FP64 conversion. JavaScriptCore
uses an exact FP64 subtraction after constructing two significands in
GP registers. Both preserve the ordered FP64 accumulation and final
FP32 rounding. [Conformance, rates, and reproduction](mx-fp4-scale.md).

### FP4 and BF16 decode schedules

The upper-lane interleave replaces an integer widen followed by a
constant shift of one narrow lane width with a shuffle against zero.
The rule covers byte, halfword and word inputs. The BF16 prequiet
schedule tests the packed halfwords for NaN and sets their quiet bits
before widening. It combines two four-lane NaN checks into one
eight-lane check and preserves the signs and payload bits. The
experiment compares both schedules individually and together.

```sh
npm run build:transform
sh corpora/float-formats/build-decode-schedules.sh
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/decode-schedules-wago"
atock -t bench -d 'as-simd: FP4 and BF16 decode schedules' -e 5m -- \
  sh corpora/float-formats/measure.sh "$root/decode-schedules-wago/wago" decode-schedules
node corpora/float-formats/report.mjs "$root/decode-schedules-results" "$(node -p 'process.arch')" decode-schedules
```

The build checks each schedule against the floating-point bit oracles
and validates the Wasm with relaxed SIMD disabled. The paired V8 and
JavaScriptCore runs and the rotating Wago runs check the decoded buffers
before recording throughput. Rates count packed input bytes.

Throughput in MiB/s on an Apple M4 Max for 524,288 BF16 input bytes or
131,072 FP4 input bytes per call. Each arrow compares the selected
ARM64 speed profile with that engine's previous as-simd profile.

| Engine | FP4 decode | BF16 decode |
| --- | ---: | ---: |
| V8 | 6,280 → 6,559 (1.04×) | 14,343 → 25,142 (1.75×) |
| JavaScriptCore | 6,823 → 8,996 (1.32×) | 18,199 → 33,156 (1.82×) |
| Wago | 3,513 → 3,464 (0.99×) | 12,523 → 14,269 (1.14×) |

The JavaScript profiles use both changes in the library decoder.
Wago uses the packed BF16 classification and keeps its widen and
shift instructions. The shuffle alone reached 0.16× the BF16
control on Wago at the larger size. The build checks that each
engine's new default matches its measured module byte for byte.
Use `AS_SIMD_BF16_PREQUIET=0` or `AS_SIMD_UPPER_LANES=0` to isolate
each change. Use `AS_SIMD_UPPER_LANES=1` to try the general shuffle rule
on other functions. The host ran on battery with a background VM
and desktop activity. [Both sizes and all schedules](results/arm64-decode-schedules.jsonl),
[raw samples and host snapshot](results/arm64-decode-schedules.tar.gz).

### Decoding two compact values per lookup

The ARM64 and AMD64 V8, JavaScriptCore, and Wago speed profiles select
FP4 pair lookup and signed FP6/FP8 lookups for SIMD-free builds with
private memory. Set `AS_SIMD_COMPACT_DECODE_PAIRS=0` to disable the
pair lookups.

The transform derives the FP4 pair table from a matched unsigned nibble
decoder and its two-word store. It also recognizes the same pattern in
unrelated code, including decoders renamed on import. For requests of
at least 256 values, it checks the output span and the contents of the
2 KiB table before reading both results in one load. The original loop
handles smaller requests, modified tables, output that overlaps the
table, and spans that can trap. The independent palette fixture exercises
these cases with `node corpora/float-formats/check-nibble-decode.mjs`.

The structural FP4 schedule versus the previous source-specific lookup,
in packed input MiB/s. Both builds use SIMD-free Wasm and the existing
`fp4` setting, which isolates the FP4 change.

| Host | Runtime | 8 KiB packed input | 128 KiB packed input |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 3,076 → 3,007 (0.98×) | 3,045 → 3,065 (1.01×) |
| M4 Max | JavaScriptCore | 3,291 → 3,109 (0.94×) | 3,181 → 2,394 (0.75×) |
| M4 Max | Wago | 1,509 → 1,461 (0.97×) | 1,733 → 1,815 (1.05×) |
| Ryzen 5950X | V8 | 2,415 → 2,346 (0.97×) | 2,210 → 2,172 (0.98×) |
| Ryzen 5950X | JavaScriptCore | 1,414 → 1,495 (1.06×) | 1,477 → 1,582 (1.07×) |
| Ryzen 5950X | Wago | 1,147 → 1,294 (1.13×) | 563 → 565 (1.00×) |

A fully unrolled verifier added 4,904 bytes to the module and slowed
JavaScriptCore on both hosts. Checking one row per iteration reduced
the increase to 615 bytes. On the M4 Max, JavaScriptCore's larger run
reached 1,862 MiB/s in forward order and 3,078 MiB/s in reverse order.
[Per-kernel rates](results/nibble-decode.jsonl) and
[raw samples, host snapshots and hashes](results/nibble-decode.tar.gz).

Use as-simd revision `6b4a7c5f`, AssemblyScript 0.28.21, and a Wago
checkout with the pinned revision available to the runner build script.

```sh
atock -t build -- sh -ec '
  npm run build:transform
  sh corpora/float-formats/build-nibble-comparison.sh 9ea7d394
  sh corpora/json-as/digit-runs/build-wago.sh build/nibble-wago
'
atock -t bench -d 'as-simd: structural FP4 comparison' -e 2m -- \
  sh corpora/float-formats/measure.sh ./build/nibble-wago/wago pair-lookup-default
node corpora/float-formats/report.mjs build/float-formats/pair-lookup-default-results \
  "$(node -p 'process.arch')" pair-lookup-default
```

The experimental `all` setting also selects FP6 and FP8. Select
individual widths with `fp4`, `fp6`, `fp8`, or a comma-separated list.
FP6 and FP8 combine two magnitude lookups into one packed
word, restore both signs in integer registers, and widen into a single
64-bit store. The shared tables occupy 4 KiB per FP6 format and 64 KiB
per FP8 format. The transform matches the scalar loop, packed loads,
halfword expansion, and paired stores. It resolves those calls and the
format enum through local declarations and named imports, including
aliases. The six-bit palette fixture uses an ordinary scalar loop with
explicit types and renamed imports. A second run adds a write to the
reader and verifies that the original decoder handles it. Scaled MX
decoding keeps its existing arithmetic.

The optimized loop verifies that the live magnitude table and expanded
table still produce the same bits. It uses the original loop for short
buffers, potentially trapping destination spans, and destinations that
overlap either table. The original loop also handles a failed table
check. The corpus verifies writes into both tables and mutations to
both encodings, including the padding word at the end of the expanded
layout.

With default speed profiles, the guarded decoder ran at these ratios
to the previous unguarded lookup. Each range covers all four FP6 and
FP8 formats and both decoded output sizes, 64 KiB and 1 MiB.

| Host | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max | 0.95–1.01× | 0.98–1.01× | 0.92–1.02× |
| Ryzen 5950X | 0.98–1.00× | 0.99–1.05× | 1.01–1.09× |

The largest loss was E4M3FN at the larger size on ARM64 Wago,
3,408 → 3,151 packed input MiB/s. The conformance checks cover the
signed, signed-padded and experimental pair layouts, including input
and output traps in loops large enough to select the fast path.
The matcher for renamed bindings produces the same Wasm hashes for
all six measured architecture and runtime combinations.
[Per-kernel rates](results/compact-decode-guards.jsonl) and
[raw samples, host snapshots and hashes](results/compact-decode-guards.tar.gz).

To reproduce the guard experiment, use `ce5f288a` and build the
comparison with `sh corpora/float-formats/build-nibble-comparison.sh b6d16445 default`.
Use the same Wago runner, measurement command and report command as
the FP4 experiment above.

The bit oracle checks every possible adjacent pair per format, including
signed zeros, subnormals, NaN payloads, and infinities. The build also checks
overlapping buffers, tail lengths, and writes before memory-boundary traps.
The timing fixture samples all packed byte values with a deterministic
pseudorandom stream.

The all-width experiment on M4 Max improved FP4 by 4.03–4.08× on V8,
3.21–3.22× on JavaScriptCore, and 2.95× on Wago over the previous
SIMD-free decoder. At the larger call size, all four FP6 and FP8 kernels
were slower across the three engines. The host ran on AC with a background
VM, indexing, and compilation activity.
[Per-kernel rates](results/arm64-pair-lookup.jsonl) and
[raw receipts and host snapshot](results/arm64-pair-lookup.tar.gz).

The earlier FP4-only default produced these rates in packed input MiB/s.
The decoded output sizes of 64 KiB and 1 MiB correspond to 8 KiB and
128 KiB of packed FP4 input.

| Runtime | 64 KiB output, prior → default | 1 MiB output, prior → default |
| --- | ---: | ---: |
| V8 | 728 → 2,944 (4.05×) | 713 → 2,918 (4.09×) |
| JavaScriptCore | 972 → 3,114 (3.20×) | 895 → 2,968 (3.32×) |
| Wago | 565 → 1,534 (2.72×) | 572 → 1,712 (2.99×) |

The FP4-only corpus module grew from 7,094 to 9,004 bytes. This profile
used the prior FP6 and FP8 lookup algorithm. Their ratios across both sizes
were 0.95–1.07×, with the largest V8 FP8 loss confined to one process
order. The confirmation ran on AC with a busy background VM and build
activity. The corpus retains the explicit `fp4` build under the receipt's
original `default` name for replay.
[Default profile rates](results/arm64-pair-lookup-default.jsonl) and
[raw receipts and host snapshot](results/arm64-pair-lookup-default.tar.gz).

```sh
npm run build:transform
sh corpora/float-formats/build-pair-lookup.sh arm64
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/pair-lookup-wago"
mode=pair-lookup-default  # Use pair-lookup for the all-width experiment.
atock -t bench -d 'as-simd: paired compact float decoding' -e 3m -- \
  sh corpora/float-formats/measure.sh "$root/pair-lookup-wago/wago" "$mode"
node corpora/float-formats/report.mjs "$root/$mode-results" arm64 "$mode"
```

#### Signed lookup tables for FP6 and FP8

The `signed` layout stores the final binary32 bits for each code,
including its sign. It combines two independent 32-bit lookups with
one shift and OR. The `signed-padded` experiment places a zero word
before each entry and after the final entry. Two overlapping 64-bit
loads then place the two results in their destination lanes, with an
OR to combine them. The four tables total 2.5 KiB for `signed` and
just over 5 KiB for `signed-padded`. Both keep the FP4 pair lookup.

ARM64 selects `signed-padded` for V8 and `signed` for JavaScriptCore
and Wago. The table gives throughput in packed input MiB/s at 1 MiB
decoded output, with the ratio to the FP4-only control in parentheses.

| Format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 | 2,546 (1.44×) | 2,758 (1.53×) | 2,193 (1.36×) |
| FP6 E3M2 | 2,577 (1.47×) | 2,706 (1.52×) | 2,071 (1.33×) |
| FP8 E4M3FN | 4,029 (1.56×) | 4,817 (1.74×) | 3,271 (1.43×) |
| FP8 E5M2 | 4,084 (1.57×) | 4,679 (1.70×) | 3,319 (1.44×) |

All four formats improved in both process orders at both sizes on all
three engines with the selected profiles. FP4 measured 0.98–1.02×
the control. The M4 Max ran on AC with a busy background VM and a build
process. The benchmark module sizes were 9,004 bytes for `fp4`, 11,302
for `signed`, and 13,880 for `signed-padded`.
[Signed rates](results/arm64-pair-lookup-signed.jsonl),
[padded rates](results/arm64-pair-lookup-signed-padded.jsonl),
and [raw results and host snapshots](results/arm64-pair-lookup-signed.tar.gz).

Set `AS_SIMD_COMPACT_DECODE_PAIRS` to either layout name to select it.
The build checks each layout against the bit oracle, confirms the tuned
defaults emit the measured Wasm byte for byte, and compares the native
SIMD builds across all settings. Use `pair-lookup-signed` or
`pair-lookup-signed-padded` as `mode` in the commands above. Both
measure against the explicit `fp4` profile.

### AMD64 compact decode

The AMD64 speed profiles use an integer-SIMD widening loop for unscaled
FP6 and FP8 buffers. Each group unpacks eight input codes into halfwords.
A byte shuffle supplies the correction for subnormal magnitudes. The
loop constructs the resulting binary32 high halfwords, including signs,
NaN payloads and infinity, then interleaves zeros to store the eight
binary32 values. The loop applies when the spans are disjoint, in bounds,
and contain at least 64 values. Small inputs and spans that could trap
or overlap use the previous loop.

The SIMD-free profiles use the padded signed lookup for FP6 and FP8
and the two-result table for FP4. The tables contain the final binary32
bits, including signed zero. Wasm SIMD and relaxed SIMD are unnecessary
for this path. Set `AS_SIMD_COMPACT_INTEGER_DECODE=0` or
`AS_SIMD_COMPACT_DECODE_PAIRS=0` to recover the respective prior profile.

The conformance check compares every adjacent FP4, FP6, and FP8 code pair
with an independent bit oracle. The boundary cases include the new
dispatch cutoff, tails, overlapping spans, and the writes preceding
a trap. The floating-point and MX suites cover the rest of the public
buffer, scalar, and arithmetic APIs.

The Ryzen 9 5950X confirmation decoded 1 MiB of output per call. These
are packed input MiB/s, with the speedup over plain SIMD in parentheses,
using the two run orders and a deterministic input covering all codes.

| Format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 | 1,496 (2.84×) | 1,848 (1.90×) | 2,512 (6.04×) |
| FP6 E3M2 | 1,545 (2.51×) | 1,875 (2.46×) | 2,413 (5.20×) |
| FP8 E4M3FN | 2,705 (2.77×) | 3,064 (2.62×) | 3,904 (5.04×) |
| FP8 E5M2 | 2,058 (2.30×) | 2,717 (2.61×) | 3,229 (4.94×) |

The normal-only input yielded 1.43–3.70× plain SIMD at the same size.
JavaScriptCore E4M3FN was the 1.43× case. The automatic JavaScript
profiles ran at 0.95–1.19× the handwritten integer schedule on the
all-code input and 0.96–1.21× on the normal-only input. The SIMD-free
profiles gained 2.98–5.49× over the prior SIMD-free FP4 decoder and
1.51–1.85× over the prior SIMD-free FP6 and FP8 decoders across both
inputs at 1 MiB. [Raw samples, module hashes and verified tables](results/x64-compact-decode.tar.gz).

Build the profiles and stage them for measurement.

```sh
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/float-formats/build-pair-lookup.sh x64
'
root=build/float-formats/pair-lookup/x64
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- env GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
  sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go "$revision"
printf '%s\n' "$revision" > "$root/wago-revision"
mkdir -p "$root/applications"
cp corpora/applications/run.mjs "$root/applications/"
cp corpora/host-snapshot.mjs corpora/float-formats/measure-pair-x64.sh "$root/"
cp build/float-formats/pair-lookup-input.bin "$root/"
node corpora/float-formats/input.mjs "$root/pair-lookup-normal.bin" pair-lookup-normal
```

Copy the three engine directories, Wago runner and revision, input
files, and JavaScript runner scripts to an AMD64 host with Node and
Bun. From that directory, run both inputs in one benchmark hold.

```sh
atock -a codex -t bench -d 'as-simd: AMD64 compact decode' -e 4m -- sh -eu -c '
  for fixture in raw normal; do
    case "$fixture" in raw) input=pair-lookup-input.bin ;; normal) input=pair-lookup-normal.bin ;; esac
    output=results-$fixture
    mkdir -p "$output"
    sha256sum v8/*.wasm jsc/*.wasm wago/*.wasm "$input" > "$output/inputs.sha256"
    AS_SIMD_COMPACT_INPUT="$input" AS_SIMD_COMPACT_RESULTS="$output" sh measure-pair-x64.sh confirm
  done
'
```

The original screen used the handwritten integer-lane code under the
`integer` profile name. Copy `hand.wasm` over that profile in a separate
staging directory and omit `confirm` to reproduce the schedule screen.
The archived native controls use source at `0cfa03f5`. The confirmation
builds the automatic integer profile at `7dbd9b79`.
Read a capture with `node corpora/float-formats/report-pair-x64.mjs RESULTS [INPUT]`.
Rates count packed input bytes, and both sizes refer to decoded output.
