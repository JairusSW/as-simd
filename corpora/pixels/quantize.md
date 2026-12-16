# Native SIMD float-to-pixel quantization

The optimizer removes FP32 clamps to the exact unsigned pixel range when
the final integer narrow already saturates to that range. It preserves
explicit nearest-even, floor, or ceiling rounding before conversion.
For byte output it uses signed conversion and a signed intermediate
16-bit pack so that large positive values stay positive until the final
unsigned narrow. Saturating conversion still maps NaNs to zero. The
proof applies to strict min and max, and to pseudo min and max when
their operand order preserves the converted NaN value. For example,
`pmin(255, pmax(0, x))` converts NaNs to zero in the inner operation.
`pmin(255, pmax(x, 0))` converts NaNs to 255, so its ceiling stays.
Run `atock -t test -- sh corpora/pixels/quantize-pack.sh check-pseudo arm64`
to check code generation and the byte and depth results through AssemblyScript.
[WebAssembly numerical semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-trunc-sat-s)

## Apple M4 Max

Numbers are input MiB/s for 1 MiB. The byte kernels use the normalized
fixture and the 16-bit kernel uses the depth fixture. Both are seeded
FP32 inputs with in-range and clipped samples. The stock and automatic
columns come from the same forward and reverse comparisons. The
handwritten comparison pairs automatic code against source that already
uses signed conversion and saturating packing.

| Kernel | Engine | Stock SIMD | Automatic | Speedup | Automatic / handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| Image bytes | V8 | 37,253 | 68,052 | 1.83× | 1.00× |
| Image bytes | JavaScriptCore | 43,099 | 67,463 | 1.57× | 0.97× |
| Image bytes | Wago | 35,576 | 41,503 | 1.17× | 1.00× |
| Normalized image bytes | V8 | 23,090 | 43,880 | 1.90× | 1.36× |
| Normalized image bytes | JavaScriptCore | 31,920 | 43,677 | 1.37× | 1.00× |
| Normalized image bytes | Wago | 27,567 | 41,158 | 1.49× | 1.15× |
| 16-bit depth | V8 | 43,956 | 74,163 | 1.69× | 1.01× |
| 16-bit depth | JavaScriptCore | 60,099 | 74,393 | 1.24× | 1.00× |
| 16-bit depth | Wago | 34,289 | 36,247 | 1.06× | 1.00× |

Compared with as-simd with only this rewrite disabled, these cases
improved by 1.36–1.69× on V8, 1.29–1.56× on JavaScriptCore, and
1.03–1.27× on Wago. The transformed affine loop also reuses its gain
and bias constants across iterations. These are shared-host samples on
AC power. The JavaScript receipts record indexing and virtualization
activity during the batch.

## Reproduce

```sh
atock -t build -- sh corpora/pixels/quantize.sh build
atock -t bench -d 'as-simd: native pixel quantization' -- sh corpora/pixels/quantize.sh measure
node corpora/pixels/quantize-report.mjs
```

The build checks bit-exact results over 4,096 raw binary32 patterns and
compares overlap and writes before traps. The Wago runner checks the
same special-value payload against stock SIMD. The byte paths consume
whole groups of four vectors, and the depth path consumes whole
groups of two. The [raw ARM64 capture](quantize-arm64.tar.gz) includes
the Wasm modules and paired results at 64 KiB and 1 MiB. The report
verifies module and fixture hashes, alignment, sample counts, and the
Wago revision.

The existing 24-program application cohort rebuilt byte for byte with
the rewrite enabled and disabled for each ARM64 and x64 engine profile.
The x64-profile pixel Wasm also passed the bit oracle on the ARM64 host.

## Bounded conversion and mantissa packing

The unsigned quantizer can bound the FP32 lanes first and then use a
relaxed signed conversion. The lower bound is the first operand of
`f32x4.pmax`, so NaNs become zero. Signed zero, infinities, and large
positive or negative inputs map to the same integer as in the original
pack. Unsigned intermediate conversions still require a range proof
because narrowing interprets those intermediate bit patterns as signed.
[WebAssembly pseudo maximum and conversion semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-fpmax).

The standard-SIMD schedule adds `2²³` to each bounded value. The
binary32 result has unit spacing, so nearest-even rounding leaves the
integer code in the low fraction bits. A byte shuffle gathers those
bits into the output. The depth path first rounds down because its
source truncates. [WebAssembly floating-point rounding rules](https://webassembly.github.io/spec/core/exec/numerics.html#floating-point-operations).

The corpus compares stock SIMD, the existing transform, and the
handwritten quantizer. Alongside normal image and depth inputs it
uses exact half-integer ties, neighboring binary32 values, NaNs,
and infinities. Both schedules are selectable with
`AS_SIMD_UNSIGNED_FLOAT_PACK=bits` or `relaxed`. Set it to `0` to retain
the original saturating-pack rewrite.

On Ryzen 9 5950X, Wago selects mantissa packing for nearest-even byte
output and V8 selects bounded conversion when Relaxed SIMD is enabled
in the module. The ratios below are geometric means of the paired
results over 64 KiB and 1 MiB, phases zero and one, and three input
fixtures. Rates are input MiB/s for aligned 1 MiB on the normalized
fixture in the comparison with stock SIMD. The profile check compares
each default function body with the corresponding measured candidate.

| Engine | Kernel | Stock MiB/s | Selected MiB/s | vs. stock | vs. previous transform | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Wago | Image bytes | 5,955 | 29,686 | 4.64× | 1.45× | 1.46× |
| Wago | Normalized image bytes | 5,280 | 23,247 | 4.07× | 1.44× | 1.47× |
| V8 | Image bytes | 5,408 | 30,487 | 5.59× | 1.18× | 1.18× |
| V8 | Normalized image bytes | 4,394 | 24,166 | 5.39× | 1.19× | 1.81× |

Depth conversion keeps the previous schedule. JavaScriptCore also
keeps it. On Ryzen the mantissa schedule reached 1.18× the prior
transform for normalized bytes, but fell to 0.87× on some image-byte
samples. On M4 Max both candidate schedules were slower than the
existing saturating-pack rewrite on all three runtimes.
[Apple and Ryzen receipts, reports, and module hashes](quantize-pack-results/bc9017d2).

```sh
arch=arm64
out="build/quantize-pack/$arch"
atock -t build -- npm run build:transform
atock -t test -- sh corpora/pixels/quantize-pack.sh build "$arch"
atock -t test -- sh corpora/pixels/quantize-pack.sh verify-profile "$arch"
atock -t bench -d 'as-simd: bounded unsigned quantization' -- \
  sh corpora/pixels/quantize-pack.sh measure "$arch"
for fixture in special normalized depth; do
  for phase in 0 1; do
    node corpora/pixels/quantize-pack-report.mjs "$out" "$fixture" "$phase"
  done
done
```

Use `x64` for the AMD64 profile. When preparing a Linux runner on
another host, build with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0`.
