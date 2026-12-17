# Saturating PCM and luma with mixed signedness

These AssemblyScript loops widen byte or halfword inputs, perform exact
arithmetic, and narrow into the destination format. The inputs model PCM
samples, unsigned levels, and image deltas. Both vector halves must read
the same inputs with the same signedness and lane order. Addition also
allows the high half to swap the operands.

`AS_SIMD_CROSS_SIGN_SATURATION=1` enables the narrow-lane rewrite in
native and SIMD-free speed builds. For example, adding an unsigned
level to signed PCM can saturate in unsigned lanes after flipping the
PCM sign bit. Flipping the result's sign bit converts it back to signed
PCM. The SIMD-free build applies the same identities before lowering
the lane operations into packed words. Set
`AS_SIMD_WORD_WIDENED_SATURATION=1` to request the SIMD-free narrowing
pass explicitly. All three AMD64 runtimes and ARM64 JavaScriptCore and
Wago select the native rewrite automatically. All three SIMD-free speed
profiles on both targets select it. Set `AS_SIMD_CROSS_SIGN_SATURATION=0`
to select the previous lowering.

The build compares stock SIMD, the previous optimizer, handwritten
narrow arithmetic, automatic native code, the direct polyfill, and
both optimized SIMD-free builds. The oracle covers every byte pair
and signed and unsigned halfword boundaries. The build also checks the
generated instruction shapes, aliases, tails, and writes before traps.

## M4 Max results

Native JavaScriptCore improved by **1.87–2.17×** at 64 KiB and
**1.24–1.25×** at 1 MiB against the previous optimizer. At 1 MiB,
Wago improved by **1.24–1.36×** against the previous optimizer and
**1.23–1.32×** against handwritten SIMD. The 1 MiB V8 native results
ranged from 0.93× to 1.01× against the previous optimizer.

For signed PCM plus an unsigned level at 1 MiB, the automatic
SIMD-free build reached 10,539 MiB/s on V8, 11,633 on JavaScriptCore,
and 8,091 on Wago. They were 166×, 153×, and 155× the previous
SIMD-free path. The JavaScript SIMD-free pairs used allocator-selected
placement. The native and Wago pairs used phase zero.
[Paired timings, input, and Wasm](cross-sign-arm64.tar.gz).

## Ryzen 9 5950X results

At 64 KiB the native rewrite improved by **1.31–1.78×** on V8,
**1.61–1.75×** on JavaScriptCore, and **1.58–1.84×** on Wago
against the previous optimizer. At 1 MiB Wago was **1.51–1.70×**
as fast as stock SIMD across all seven kernels. JavaScriptCore
reached **1.59–1.72×** stock SIMD across the four luma kernels.

At 1 MiB the optimized SIMD-free build processed the PCM-plus-level
kernel at 3,979 MiB/s for V8, 5,270 for JavaScriptCore, and 3,392
for Wago. The paired speedups over the previous fallback were
98×, 118×, and 107×. JavaScript used allocator-selected placement for
the SIMD-free pairs. The native and Wago pairs used phase zero.
[Paired timings, input, and Wasm](cross-sign-ryzen.tar.gz).

At `8ee956b3`, the default build for each target and runtime emitted
the same Wasm as its selected benchmark profile. The 24-program
deployment rebuild also matched the archived Wasm for all 18 runtime,
placement, and SIMD or SWAR configurations.

```sh
arch=arm64
input=build/twitter.min.json
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$input"
atock -t build -d 'as-simd: cross-sign saturation builds' -- env "PATH=$PATH" sh -ec '
  npm run build:transform
  sh corpora/saturating-mix/cross-sign.sh "$1" build "$2"
  sh corpora/saturating-mix/cross-sign.sh "$1" runner
' sh "$arch" "$input"
atock -t bench -d 'as-simd: cross-sign saturation' -e 5m -- \
  env "PATH=$PATH" AS_SIMD_BUN="$(command -v bun)" sh corpora/saturating-mix/cross-sign.sh "$arch" measure
node corpora/saturating-mix/cross-sign.mjs report "build/cross-sign/$arch"
```

## Unsigned output clamps

`unsigned-clamps.ts` applies and removes signed offsets from unsigned
luma and offset-binary PCM, and clips the sum of two signed residuals
into an unsigned output. Flipping the sign bit of the unsigned input
moves the first two operations into signed saturating arithmetic. For
two signed residuals, subtracting the complemented biased right operand
from the biased left operand gives the sum plus one. Two unsigned
saturating subtractions produce the clipped result, with no wider lanes.

Set `AS_SIMD_UNSIGNED_CLAMP_CORPUS=1` for both the build and
measurement commands. Report with
`node corpora/saturating-mix/cross-sign.mjs report "build/unsigned-clamps/$arch"`.
The same runtime presets select this lowering as the other
cross-signed saturation cases. Set
`AS_SIMD_CROSS_SIGN_UNSIGNED_CLAMP=0` to disable just the unsigned
clamp extensions.

| Runtime and target | Native at 1 MiB vs. previous optimizer | SWAR at 1 MiB vs. previous fallback |
| --- | ---: | ---: |
| M4 V8 | 0.92–1.01× | 90–141× |
| M4 JavaScriptCore | 1.24–1.25× | 79–122× |
| M4 Wago | 1.24–1.31× | 94–137× |
| Ryzen V8 | 1.05–1.43× | 66–106× |
| Ryzen JavaScriptCore | 1.25–1.60× | 56–90× |
| Ryzen Wago | 1.24–1.28× | 61–83× |

Ryzen Wago reached **1.52–1.58× stock SIMD** and **1.24–1.32×
handwritten SIMD** across the six kernels at 1 MiB. Its offset-PCM
mix reached **10,914 MiB/s**. At the same size, M4 JavaScriptCore's
SIMD-free offset-PCM mix reached **9,110 MiB/s**, or **120×** the
previous fallback. M4 V8 retains the previous native lowering.
Both captures used phase zero for the native and SIMD-free pairs.
[M4 archive](unsigned-clamps-arm64.tar.gz) ·
[Ryzen archive](unsigned-clamps-ryzen.tar.gz).

## One portable Wasm build for both hosts

Set neither `AS_SIMD_TARGET` nor `AS_SIMD_ENGINE` when compiling to use
the portable SIMD-free speed defaults. They apply the mixed-signedness
identities, fold same-signed widening and narrowing, and compute signed
saturation directly on packed words. The SIMD-enabled portable build
keeps its existing rules. `AS_SIMD_WORD_WIDENED_SATURATION=0` disables
the widening fusion. `AS_SIMD_WORD_SIGNED_SATURATION=0` selects the
previous signed clamp implementation.

The build checks 21 kernels against a numeric oracle and the original
SIMD implementation. At 1 MiB, these are geometric means in MiB/s
from direct pairs with the previous portable fallback. Both hosts ran
the same Wasm.

| Host | Runtime | Optimized SWAR | vs. previous portable SWAR |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 7,447 | 47.8× |
| M4 Max | JavaScriptCore | 8,497 | 46.0× |
| M4 Max | Wago | 5,870 | 45.3× |
| Ryzen 9 5950X | V8 | 3,109 | 44.4× |
| Ryzen 9 5950X | JavaScriptCore | 4,170 | 48.0× |
| Ryzen 9 5950X | Wago | 2,844 | 38.7× |

All 17 widened kernels exceeded 1.5× the previous portable fallback
on every runtime. The four direct signed clamps started from an
already packed baseline. On Ryzen V8, the direct byte and halfword
mixes each took 6% longer than the previous fallback at 1 MiB.
Wago's widened PCM mix reached **7,250 MiB/s** on M4 and **3,012 MiB/s**
on Ryzen, respectively **139×** and **94×** the previous fallback.
In separately paired comparisons the portable SWAR geometric means
were 0.16–0.39× stock SIMD throughput across the six host and engine
pairs.

The portable module shrank from 19,734 to 12,897 bytes. The
default emitted the measured Wasm byte for byte and allocated no
vectors during the oracle runs.
[M4 raw timings, input, and Wasm](portable-saturation-arm64.tar.gz) ·
[Ryzen raw timings, input, and Wasm](portable-saturation-ryzen.tar.gz).

```sh
atock -t build -d 'as-simd: build portable saturation' -- env "PATH=$PATH" sh -ec '
  sh corpora/saturating-mix/portable.sh build build/twitter.min.json
  sh corpora/saturating-mix/portable.sh runner
'
atock -t bench -d 'as-simd: portable saturation' -e 10m -- \
  env "PATH=$PATH" AS_SIMD_BUN="$(command -v bun)" sh corpora/saturating-mix/portable.sh measure
node corpora/saturating-mix/cross-sign.mjs report-portable build/portable-saturation
```
