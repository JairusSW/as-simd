# Tagged byte lookups

The composed-index transform tracks the possible high nibbles of lookup
indices through byte comparisons, Boolean operations, bit selection, and
byte shuffles. It uses the relaxed opcode only when every possible
index is in 0–15 or 128–255, where the strict and relaxed instructions
have identical results. The module must already enable Relaxed SIMD.
[WebAssembly swizzle semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-ivrelaxed-swizzle-lane).

On AMD64, the measured Wago revision lowers strict swizzle to a
saturating byte add followed by a byte shuffle. The proven relaxed
operation goes directly to the shuffle.
[Wago AMD64 lowering at the benchmark revision](https://github.com/wago-org/wago/blob/227dfd64ddb3760ae8547eb69a27da38c6cd8676/src/core/compiler/backend/railshot/amd64/simd.go#L657).

The corpus uses ordinary AssemblyScript swizzles for palette mapping
with a level cutoff, a separate opacity plane, and mask-based selection.
`plain` and `control` retain strict swizzles, and `hand` spells the
relaxed opcode directly. `auto` uses the transform to prove the same
rewrite. The build checks the emitted opcodes, unaligned and overlapping
buffers, block tails, and writes before trapping at memory boundaries.

AMD64 V8 and Wago speed builds select the proof automatically when
Relaxed SIMD is enabled. Set `AS_SIMD_COMPOSED_SWIZZLES=0` to restore
the narrower proof or `=1` to try it on JavaScriptCore.

## Ryzen 9 5950X

Each cell gives generated throughput at 1 MiB in input MiB/s and the
speedup over stock SIMD across 64 KiB and 1 MiB, both module orders,
and aligned and one-byte-shifted buffers. The ratios are geometric
means of within-pair medians.

| Palette | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Level cutoff | 29,980 · 3.07× | 31,172 · 1.31× | 19,816 · 1.80× |
| Separate opacity | 22,412 · 2.36× | 21,969 · 1.28× | 18,506 · 1.88× |
| Mask selection | 22,147 · 2.49× | 22,026 · 1.40× | 16,501 · 1.74× |

Against the matched transform control, V8 gained 14–19% and Wago gained
10–16%. Wago stayed ahead of the control in every placement, size, and
order. JavaScriptCore's level-cutoff kernel reached 0.82× the control,
so that runtime keeps the narrower proof by default. The automatic
V8 and Wago loops reached 2.18–2.88× and 1.69–1.81× their respective
handwritten relaxed-SIMD controls, which use the original loop schedule.

The 24-program relaxed SIMD cohort and the utf-as validator compiled
byte-identically with the proof enabled and disabled. The validator
also passed checks for valid, malformed, and truncated UTF-8 across
vector boundaries.
[Measured Wasm hashes, verified reports, and raw samples](results/composed/c5e1ec1c).

```sh
atock -t build -- npm run build:transform
atock -t test -- sh corpora/tagged-lookup/composed.sh build
atock -t test -- sh corpora/tagged-lookup/composed.sh verify-profile
atock -t bench -d 'as-simd: composed palette indices on AMD64' -- \
  sh corpora/tagged-lookup/composed.sh measure
out=build/tagged-composed/x64
for phase in 0 1; do
  AS_SIMD_PAIRED_PHASE="$phase" node corpora/tagged-lookup/composed-report.mjs "$out/phase-$phase" "$out"
done
```

Set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` on the build command when
preparing the Wago runner for Linux from another host.
The capture used transform revision `c5e1ec1c`, AssemblyScript 0.28.20,
Node 26.4.0, Bun 1.4.0, and Wago `227dfd64`. To replay the reports,
extract the phase directories from `samples.tar.gz` into a rebuilt
output directory and run the report commands above.
