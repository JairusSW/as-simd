# Three-input Boolean word maps

The [AssemblyScript corpus](index.ts) has seven ordinary vector loops with
independent input and destination cursors: XOR, AND, OR, three mixed Boolean
expressions, and bitselect. The transform now recognizes any tree of at most
two pure Boolean operators over exactly three direct vector loads. The
operation and cursor shape determine eligibility; names and source paths do
not. The existing whole-span guard and ordered tail preserve overlapping
memory, unaligned loads, writes before traps, and SIMD-free fallback.

The automatic schedule selects word maps for Wago on ARM64 and AMD64. ARM64
Wago keeps the existing loop below 1 MiB because several forced word maps
regressed on resident spans of 16–512 KiB. At 1 MiB, all seven kernels gained
on both Wago hosts. V8 and JavaScriptCore
retain their prior defaults: several ARM64 speed-profile operations were
about 3x faster on the existing schedule, and the AMD64 JavaScriptCore gain
has only been established at 1 MiB. The portable no-hint default is also
unchanged. `AS_SIMD_WORD_CURSOR_MAPS=word` forces the candidate for a trial.

The table gives the geometric mean control/word throughput ratio across the
seven operations. These are gains over the previous **SIMD-free** loop, not
stock native SIMD. Every JS operation has nine paired samples in each module
order; Wago has a median from each order. The input length was 1 MiB. Each JS
round processed 4 MiB, and each Wago round processed 32 MiB.

| Host and profile | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max portable trial | 1.076x | 1.216x | — |
| M4 Max speed trial | 0.533x | 0.553x | **1.209x selected** |
| Ryzen 9 5950X portable trial | 1.012x | 1.145x | **1.128x selected** |

At 1 MiB, the selected Wago default reached these input rates in MiB/s. The
ARM64 row uses the guarded automatic module; AMD64's automatic module is
byte-identical to the forced word module.

| Operation | M4 control → automatic | Ryzen control → automatic |
| --- | ---: | ---: |
| Three-input XOR | 2,678 → 3,110 | 9,195 → 10,486 |
| Three-input OR | 2,571 → 3,107 | 8,950 → 10,384 |
| Three-input AND | 2,501 → 3,112 | 8,929 → 10,143 |
| AND then OR | 2,602 → 3,092 | 8,848 → 10,191 |
| OR then XOR | 2,506 → 3,088 | 8,981 → 10,200 |
| AND-NOT then XOR | 2,646 → 3,103 | 8,773 → 9,313 |
| Bitselect | 2,569 → 3,044 | 7,506 → 8,363 |

The [archived samples](results/selection) include every operation and both
orders. The [reporter](report.mjs) checks the source, payload, Wasm, and Wago
revision hashes before computing each operation's ratio. The AMD64 speed
profiles emit the same control and word modules as the portable build.
The short-span captures cover 1 KiB through 512 KiB on ARM64 and AMD64 Wago.
On ARM64, the forced word geometric mean was 0.95–0.99x below 1 MiB, while
the guarded automatic default was 1.02–1.09x across the sampled short sizes
and 1.20x at 1 MiB. On AMD64, the forced word mean was 1.01x at 1 KiB and
1.11–1.13x from 16 KiB through 512 KiB.

`npm run test:pointwise-logic` builds native SIMD and portable, ARM64, and
AMD64 SIMD-free profiles. It validates the SIMD-free feature set, checks the
automatic choice against the forced and control modules, then compares exact
outputs and memory after 420 unaligned, overlapping, and trap cases across
all 22 modules on V8 and JavaScriptCore. Both Wago runners passed their
output check on all seven kernels. The existing 24-program ARM64 and AMD64
Wago defaults were byte-identical to the prior transform. The previous
single-kernel XOR corpus still verifies against its archived modules.

From the repository root, rebuild the corpus and check the captured results:

```sh
atock -t test -d 'as-simd: three-input Boolean parity' -- npm run test:pointwise-logic
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/pointwise-logic/twitter.min.json
node corpora/pointwise-logic/report.mjs
```

For a new paired measurement, call `corpora/applications/run.mjs` with the
control and word modules in both orders, `AS_SIMD_INPUT_SPANS=3`, a 1 MiB
vector length, and 4 MiB per round under `atock -t bench`. Build Wago's
pinned runner with `sh corpora/json-as/digit-runs/build-wago.sh` and pass
`pointwise-logic` as its suite, with
`AS_SIMD_STREAM_SWEEP_BYTES=1048576`. For AMD64, stage the modules,
payload, harness, and Linux Wago runner on `remote` and measure under
`atock --on remote -t bench`.
