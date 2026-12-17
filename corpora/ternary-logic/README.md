# Ternary SIMD Boolean synthesis

The transform recognizes bitwise expressions over three vector values.
It evaluates the expression on all eight Boolean input assignments and
selects the least-cost equivalent recipe in a bounded search. The search
uses AND, AND-NOT, OR, XOR, NOT, and bit selection. It prices bit
selection at one operation on ARM64 and three on AMD64, where it takes
several Boolean instructions. Stable loads and local assignments retain
their original effects even when a recipe drops an input.

The four kernels apply consensus, disagreement, unanimity, or a priority
mask to a previous frame or bit plane. The automatic, stock, and matched
control builds use the same AssemblyScript. The handwritten build
expresses the shorter formulas directly.

| Kernel | Stock SIMD Boolean ops per vector | ARM64 Wasm ops | AMD64 Wasm ops |
|---|---:|---:|---:|
| Consensus | 5 | 2 | 4 |
| Disagreement | 5 | 3 | 3 |
| Unanimity | 6 | 4 | 4 |
| Masked agreement | 3 | 2 | 2 |

The build checks the truth tables, the emitted operation counts, and
results against a scalar per-bit oracle. The oracle covers unaligned
buffers, exact and shifted aliasing, zero blocks, and writes before a
memory trap. A separate Wasm fixture verifies that a load still traps
when its input is absent from the simplified result.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/ternary-logic/run.sh build "$arch"
atock -t bench -d 'as-simd: ternary Boolean synthesis' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/ternary-logic/run.sh measure "$arch"
node corpora/ternary-logic/report.mjs "build/ternary-logic/$arch/results"
```

For AMD64, cross-build with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0`.
Stage the modules, payload, Wago runner, and measurement scripts on the
AMD64 host. The comparisons use paired module orders on all three
engines at 64 KiB and 1 MiB.

## M4 Max

These ranges cover the four kernels at 1 MiB. Throughput is from the
direct pairs against stock SIMD.

| Engine | Optimized MiB/s | vs. stock SIMD | vs. matched transform | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 25,949–26,516 | 1.00–1.02× | 1.02–1.05× | 0.99–1.01× |
| JavaScriptCore | 26,439–27,891 | 0.99–1.01× | 0.98–1.00× | 1.00× |
| Wago | 19,965–22,679 | 1.16–1.29× | 1.00–1.18× | 1.07–1.18× |

The consensus loop gained 17–18% over the matched Wago profile across
both buffer sizes. [M4 report](results/arm64.md) ·
[M4 raw samples](results/arm64-samples.tar.gz).

V8 TurboFan emitted 20 static Boolean instruction sites in the stock
consensus function. The synthesized function emitted eight, comprising
four EOR and four BSL instructions. [V8 instruction counts and Wasm hashes](results/arm64-v8-isa.json).

## Ryzen 9 5950X

| Engine | Optimized MiB/s at 1 MiB | vs. stock SIMD | vs. matched transform | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 23,191–24,032 | 1.00–1.08× | 1.00–1.02× | 1.00–1.01× |
| JavaScriptCore | 23,394–23,875 | 1.09–1.25× | 0.99–1.01× | 1.12–1.29× |
| Wago | 16,711–20,519 | 1.55–1.69× | 1.09–1.24× | 1.31–1.52× |

Tuned ARM64 and AMD64 Wago speed builds select synthesis
automatically. On V8 and JavaScriptCore, enable it with
`AS_SIMD_TERNARY_LOGIC=1`. Set it to `0` to isolate the rewrite
from the surrounding loop scheduler.
[Ryzen report](results/x64.md) · [Ryzen raw samples](results/x64-samples.tar.gz).

## Packed integer synthesis

`AS_SIMD_WORD_TERNARY_LOGIC=1` enables the same truth-table search for
32-bit and 64-bit integers, including scalar expressions in SIMD builds.
The packed integer search counts AND and complement separately and
doesn't use SIMD bit selection. With the word corpus variant, the
matched control and automatic builds compile the original AssemblyScript
with SIMD disabled and packed locals enabled in both profiles.
The plain and handwritten SIMD modules serve as hardware baselines.

```sh
export AS_SIMD_TERNARY_VARIANT=word
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/ternary-logic/run.sh build "$arch"
atock -t bench -d 'as-simd: packed ternary Boolean synthesis' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/ternary-logic/run.sh measure "$arch"
out="build/ternary-logic-word/$arch"
node corpora/ternary-logic/report.mjs "$out/results" "$out"
```

Passing the build directory checks the input and module hashes against
each timing receipt before calculating throughput.

### M4 Max packed results

At 1 MiB, three of the four kernels have fewer packed Boolean operations
in the emitted Wasm. Disagreement drops from 16 to 11 instruction sites.
The V8 timings were effectively unchanged, while the JavaScriptCore
disagreement and unanimity loops gained 5% and 4% over the matched SWAR
control. These four kernels favor hardware SIMD at both sizes.

| Engine | Packed MiB/s | vs. stock SIMD | vs. matched SWAR |
|---|---:|---:|---:|
| V8 | 7,108–8,699 | 0.28–0.34× | 1.00× |
| JavaScriptCore | 14,758–15,381 | 0.56–0.57× | 1.00–1.05× |
| Wago | 10,273–11,694 | 0.61–0.64× | 1.00–1.02× |

[Per-kernel results](results/word/arm64.md) ·
[Raw samples](results/word/arm64-samples.tar.gz).

### Ryzen 9 5950X packed results

At 1 MiB, JavaScriptCore's disagreement loop had the largest gain
over the matched SWAR control, from 7,609 to 9,317 MiB/s.

| Engine | Packed MiB/s | vs. stock SIMD | vs. matched SWAR |
|---|---:|---:|---:|
| V8 | 5,314–8,051 | 0.22–0.33× | 0.92–1.02× |
| JavaScriptCore | 9,100–11,652 | 0.51–0.63× | 0.95–1.23× |
| Wago | 5,085–5,946 | 0.43–0.48× | 0.97–1.12× |

[Per-kernel results](results/word/x64.md) ·
[Raw samples](results/word/x64-samples.tar.gz).

### Scratch localization control

`AS_SIMD_TERNARY_VARIANT=word-scratch` enables Boolean synthesis in
both packed modules. Only the automatic module uses the transform's
`AS_SIMD_WORD_SCRATCH=private` profile, which replaces internal scratch
globals with function locals when every read is dominated by a write
in the same straight-line region. All four resulting packed loops
have zero scratch-global accesses. The build checks the same aliasing
and trap cases as the other profiles.

Run the packed commands above with `word-scratch` in place of `word`
and set `out="build/ternary-logic-word-scratch/$arch"` for the report.

On M4 at 1 MiB, the private profile ran 1.80–2.08× as fast as the
matched V8 SWAR path and 1.18–1.24× as fast on Wago. The rates in the
table use the direct stock SIMD pairs.

| Engine | Packed MiB/s | vs. stock SIMD | vs. SWAR with scratch globals |
|---|---:|---:|---:|
| V8 | 14,708–15,675 | 0.57–0.61× | 1.80–2.08× |
| JavaScriptCore | 14,770–15,762 | 0.56–0.59× | 1.00–1.03× |
| Wago | 12,642–14,719 | 0.74–0.79× | 1.18–1.24× |

[M4 per-kernel results](results/word-scratch/arm64.md) ·
[Raw samples](results/word-scratch/arm64-samples.tar.gz).

On Ryzen at 1 MiB, the same comparison produced the following rates.

| Engine | Packed MiB/s | vs. stock SIMD | vs. SWAR with scratch globals |
|---|---:|---:|---:|
| V8 | 11,864–14,640 | 0.53–0.66× | 2.45–3.97× |
| JavaScriptCore | 11,076–13,443 | 0.61–0.65× | 1.05–1.25× |
| Wago | 6,401–8,126 | 0.60–0.67× | 1.23–1.67× |

[Ryzen per-kernel results](results/word-scratch/x64.md) ·
[Raw samples](results/word-scratch/x64-samples.tar.gz).

With packed Boolean synthesis enabled in tuned builds, the transform
tries private scratch automatically for ARM64 V8 and Wago and for all
three AMD64 engines. An explicit
`AS_SIMD_WORD_SCRATCH` value still selects the scratch policy.
`AS_SIMD_TERNARY_VARIANT=word-scratch sh corpora/ternary-logic/run.sh
verify-profile "$arch"` compares the selected binaries byte for byte
with the measured profiles.

## Complementary literal masks

`AS_SIMD_LOGIC_LITERAL_MASKS=1` lets Boolean synthesis treat a literal
vector and its complement as opposite forms of one input. Channel
overlays can become a single bit-select. When both arms of a select
XOR with the same input, the four-input search can now apply that XOR
once to the selected result.

The literal-mask suite builds a channel overlay, parity overlay, and
masked union in stock SIMD, as-simd, and handwritten bit-select forms.
Use `AS_SIMD_TERNARY_VARIANT=literal sh corpora/ternary-logic/run.sh build arm64`
to build and check it. The same variant supports the `measure` action.
Run `node corpora/ternary-logic/report.mjs RESULTS BUILD literal`
to reconstruct paired rates from the receipts.

On M4 at 1 MiB, the transform produced these input rates and speedups
against paired stock SIMD.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Channel overlay | 35,372 MiB/s (1.51×) | 37,471 MiB/s (1.00×) | 29,082 MiB/s (1.37×) |
| Parity overlay | 23,527 MiB/s (1.13×) | 27,618 MiB/s (1.00×) | 23,869 MiB/s (1.29×) |
| Protected overlay | 23,640 MiB/s (1.13×) | 28,115 MiB/s (1.00×) | 23,521 MiB/s (1.22×) |

At 1 MiB, V8 and JavaScriptCore matched the handwritten bit-select
loops. Wago beat them by 21–23%. Qualification covered aliased
buffers, trapping loads, and both target builds. The 24 tuned ARM64
application binaries matched their previous build byte for byte.
[Wasm and paired timing samples](results/literal-masks-arm64.tar.gz).

Tuned ARM64 V8 and Wago builds now select literal-mask fusion
automatically. V8 uses this rule only when the expression contains a
literal mask. Disable it with `AS_SIMD_LOGIC_LITERAL_MASKS=0`.
The `literal` variant's `verify-default` action checks emitted Wasm
against the measured profiles on both target architectures.

On Ryzen at 1 MiB, the literal-mask variants reached **21,910–23,258
MiB/s on V8**, or **1.76–1.93× stock SIMD** in direct pairs. Their rates
against the existing tuned control were 0.99–1.00×. JavaScriptCore
and Wago also stayed close to their controls, so the literal-mask
rule remains opt-in on AMD64.
[Ryzen Wasm and paired timing samples](results/literal-masks-ryzen.tar.gz).
