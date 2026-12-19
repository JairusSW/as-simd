# Independent three-input XOR

The [AssemblyScript source](index.ts) XORs three independent input spans into
a fourth span. This is a generic pointwise operation, with no package or
function-name match in the optimizer. The new word-loop matcher accepts four
independently advancing cursors. Its whole-span guard and ordered tail keep
unaligned accesses, forward overlaps, writes before traps, and SIMD-free
feature requirements intact.

The automatic schedule selects the word loop for ARM64 and AMD64 Wago speed
profiles. ARM64 Wago now keeps its existing loop below 1 MiB; the archived
ARM64 Wago rate below is the earlier forced trial without that size guard.
It keeps the existing loop for ARM64 V8 and JavaScriptCore, where
that loop was about 3x faster than the forced word variant. AMD64 V8 also
favored the control. AMD64 JavaScriptCore gained at 1 MiB, but a 4 MiB
comparison was dominated by alternating cache order, so its default remains
the control. The portable profile remains on its prior default. Setting
`AS_SIMD_WORD_CURSOR_MAPS=word` forces the trial for experiments.

Each 1 MiB JS comparison used four calls per round and nine paired samples in
each module order. The values below are geometric means of all 18 paired
control/word time ratios. Wago used 32 calls per round and the median time in
each order. These are gains over the previous SIMD-free loop, not stock native
SIMD.

| Host and profile | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max portable trial | 1.103x | 1.214x | 1.318x |
| M4 Max speed trial | 0.328x | 0.311x | 1.194x forced trial |
| Ryzen 9 5950X portable trial | 0.963x | 1.123x | **1.159x selected** |

At 4 MiB on Ryzen JavaScriptCore the combined ratio was 1.036x, with a large
alternating first-module cache effect in individual samples. The selection
therefore requires the measured Wago engine and a named architecture. The
[reporter](report.mjs) verifies input, source, module, and Wago revision hashes
from the [archived receipts](results/selection) before printing the ratios.

`npm run test:pointwise-xor` rebuilds native SIMD, portable SIMD-free, and six
architecture and engine profiles. It validates that all fallback modules have
no SIMD features, checks which default was selected, and compares exact
outputs and memory after 60 unaligned, overlapping, and trap cases across all
22 modules. Both ARM64 and AMD64 Wago runners passed the corpus parity check.
The [Boolean family corpus](../pointwise-logic) checks the current guarded
ARM64 default across short and full spans.

To rebuild and verify the archived receipts from the repository root:

```sh
atock -t test -d 'as-simd: three-input XOR parity' -- npm run test:pointwise-xor
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/pointwise-xor/twitter.min.json
node corpora/pointwise-xor/report.mjs
```

For a new local measurement, use `corpora/applications/run.mjs` with
`AS_SIMD_INPUT_SPANS=3 AS_SIMD_BUFFER_PHASE=0`, passing the control and word
modules in both orders, a 1 MiB vector length, and 4 MiB per round. Run that
command under `atock -t bench`. Build the pinned Wago runner with
`sh corpora/json-as/digit-runs/build-wago.sh` and pass `pointwise-xor` as its
suite with `AS_SIMD_STREAM_SWEEP_BYTES=1048576`. On AMD64, stage the same Wasm modules,
payload, harness, and a Linux Wago runner on `remote`, then measure under
`atock --on remote -t bench`.
