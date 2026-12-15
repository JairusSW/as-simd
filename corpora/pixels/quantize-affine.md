# Quantizing normalized FP32 samples

The transform recognizes a strict FP32 clamp followed by a scale or bias
and a saturating pack. It evaluates the affine expression at both clamp
endpoints, rounding each calculation to binary32. It removes the clamp
when those endpoints already reach the final integer limits. The proof
also works for a reversed scale, such as mapping depth from 1 down to 0.

The generated code preserves each multiply, add, or subtract and the
explicit rounding before conversion. NaNs still become zero during
saturating conversion. The transform also checks whether a positive code
could cross the sign bit of an intermediate that the next narrow reads
as signed. [WebAssembly saturating conversion](https://webassembly.github.io/spec/core/exec/numerics.html#op-trunc-sat).

The three AssemblyScript kernels quantize to unsigned luma bytes,
unsigned 16-bit depth, and signed PCM16. The output oracle covers raw FP32
bit patterns, including signaling and quiet NaNs, both signed zeros,
infinities, subnormals, and nearest-even ties, along with buffer overlap
and writes before an out-of-bounds trap.

## M4 Max results

Rates are geometric means across the three kernels in input MiB/s.
The rule-off comparison uses the same transform settings with the
affine-clamp fold disabled. SWAR speedups also use the rule-off
SIMD-free build as the control.

| Runtime | Size | Plain SIMD | Automatic SIMD | vs plain SIMD | vs rule off | Optimized SWAR | SWAR vs rule off |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 25,373 | 49,829 | 1.96× | 1.62× | 6,554 | 1.39× |
| JavaScriptCore | 64 KiB | 35,315 | 50,860 | 1.44× | 1.45× | 9,203 | 1.41× |
| Wago | 64 KiB | 24,020 | 30,952 | 1.29× | 1.19× | 5,640 | 1.68× |
| V8 | 1 MiB | 24,828 | 50,009 | 2.01× | 1.62× | 6,442 | 1.36× |
| JavaScriptCore | 1 MiB | 37,749 | 54,641 | 1.45× | 1.45× | 9,280 | 1.39× |
| Wago | 1 MiB | 27,351 | 36,492 | 1.33× | 1.22× | 5,931 | 1.72× |

At 1 MiB, V8's depth quantizer reached **59,468 MiB/s**, or **2.34×**
plain SIMD. Wago's luma quantizer reached **40,172 MiB/s** with SIMD,
or **1.54×** plain SIMD, and **2.20×** the previous SIMD-free rate.

The default ARM64 builds matched the exact timed candidates. The
automatic and handwritten binaries matched for each SIMD and SWAR
profile. The AMD64-target builds passed the same numerical oracle.
All nine profiles per architecture of the original 24-program corpus
passed their output checks and matched the archived Wasm hashes.
[Timing receipts, Wasm, runtime revisions, and cohort hashes](results/arm64-quantize-affine.tar.gz).

## Reproduce

```sh
atock -t build -d 'as-simd: affine quantizers' -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  npm run build:transform
  node transform/__tests__/float-clamp.test.mjs
  sh corpora/lane-clamp/saturated-threshold.sh build quantize-affine
'
atock -t bench -d 'as-simd: affine quantizers' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/lane-clamp/saturated-threshold.sh measure quantize-affine
node corpora/lane-clamp/report-saturated-threshold.mjs --affine-quantize
```

Replay the archived measurements without retiming:

```sh
mkdir -p build/quantize-affine-replay
tar -xzf corpora/pixels/results/arm64-quantize-affine.tar.gz -C build/quantize-affine-replay
node corpora/lane-clamp/report-saturated-threshold.mjs --affine-quantize build/quantize-affine-replay > build/quantize-affine-replay/rebuilt.jsonl
cmp build/quantize-affine-replay/summary.jsonl build/quantize-affine-replay/rebuilt.jsonl
```

Set `AS_SIMD_FLOAT_AFFINE_CLAMP=0` to isolate this fold. The runner also
compares plain SIMD and the direct handwritten expression, and runs
the rule-on and rule-off builds with Wasm SIMD disabled.
