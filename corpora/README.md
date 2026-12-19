# AssemblyScript SIMD corpus

Run `npm run test:corpora` to build and check the complete standalone
profile matrix after installing dependencies.

### Build the 24 standalone programs

From the as-simd repository root, these commands compile and check each program against its handwritten and plain SIMD versions. All sources for this build are in this checkout.

```sh
npm install --no-save --package-lock=false assemblyscript@0.28.20 typescript@5.9.3
npm run build:transform
node corpora/loop-constants/individual.mjs build-current
node corpora/loop-constants/individual.mjs build-arm64
node corpora/loop-constants/individual.mjs build-v8
node corpora/loop-constants/individual.mjs build-jsc
node corpora/loop-constants/individual.mjs build-wago
node corpora/loop-constants/individual.mjs build-swar
for wasm in build/corpora/individual/*/current-swar.wasm; do
  wasm-tools validate --features all,-simd,-relaxed-simd "$wasm"
done
```

To verify the archived Ryzen results from this checkout, fetch the exact json-as fixture and run the report. The report checks the input digest, both module digests and the sample medians for every program.

```sh
curl -fsSL https://raw.githubusercontent.com/JairusSW/json-as/6714ad630d129b00c2d8f9d9964daf49fd88419a/assembly/__benches__/payloads/twitter.min.json -o build/twitter.min.json
node corpora/loop-constants/current-report.mjs build/twitter.min.json
```

Each directory under `build/corpora/individual/` contains `native.wasm`, `hand.wasm`, `current-portable.wasm`, and `current-x64.wasm`. The other commands add ARM64 and explicit V8, JavaScriptCore, and Wago profiles for portable, ARM64, and AMD64 builds, plus a SIMD-disabled fallback. Each mode checks outputs and memory against the plain SIMD module across short tails, unaligned pointers, and overlapping spans. `build-swar` also validates every module with SIMD features disabled using Binaryen; the `wasm-tools` loop is an independent check when that tool is installed. These builds do not measure throughput. The complete FLAC and zlib applications also have independent build scripts and decoder checks. [Plain AssemblyScript](applications), [handwritten implementations](handwritten), [FLAC](#complete-lossless-audio-encoding), [zlib](#encoding-zlib-stored-blocks).

Build the current 24-program cohort with `sh corpora/build.sh`. Compare `build/corpora/index-native.wasm` against `index-drop-in.wasm` (no target flag) or `index-folded-x64.wasm` (AMD64 deployment). `index-handwritten.wasm` is the independent handwritten baseline. The full rebuild preserves the earlier measurements by explicitly selecting their previous compiler settings. [Current results and independent program builds](#keeping-vector-constants-in-registers).

The current M4 Max comparison includes plain SIMD, handwritten SIMD, the
default SIMD transform, the direct polyfill, and optimized SWAR on V8,
JavaScriptCore, and Wago. [Default transform results and reproduction](cohort/README.md#default-transform-on-m4-max).

Run `sh corpora/build.sh` from a checkout with npm dependencies installed. The build produces plain SIMD, portable, ARM64, x64, and scalar fallback modules in `build/corpora/`. All SIMD configurations use the same compiler and optimization level.

For the current scalar-only x64 cohort, run `sh corpora/applications/packed.sh build` after the main build. The current default is `build/corpora/cohort-packed-masks.wasm`. The script also builds each intermediate scalar profile for paired comparisons. [Scalar cohort measurements](#complete-lossless-audio-encoding).

The byte-window corpus compares native SIMD, two-word SWAR, optimized unsigned byte extrema and handwritten load reuse on V8, JavaScriptCore and Wago. [Throughput and reproduction](byte-windows).

The prefix-carry corpus runs PNG Sub and audio delta reconstruction using ordinary AssemblyScript SIMD. It compares carrying the previous block through every prefix stage with producing the local prefix independently. [Throughput and reproduction](prefix-carry).

The buffer-addressing corpus compares independent cursors, a shared index, end-relative addressing, and cache-line alignment on five audio, image and bitmap operations. [Throughput and reproduction](buffer-addressing).

The overlap-streams corpus tests when grouped SIMD and mixed GP/SIMD loops can process a destination that starts inside an input span. [Overlap checks, throughput, and reproduction](overlap-streams).

The affine-counts corpus benchmarks UTF-16 text sizing, non-ASCII counting, and two JSON character scans on V8, JavaScriptCore, and Wago. It compares ordinary mask popcounts with handwritten and automatic SIMD batches. [Throughput and reproduction](affine-counts).

The UTF-16 sizing corpus runs the complete utf-as length function on full JSON documents and text with supplementary characters. It compares packed SIMD, mixed GP/SIMD, and SIMD-free builds. [Throughput and reproduction](utf-length/groups).

The utf-as transcoding comparison measures stock utf-as, as-simd and native simdutf in both directions on M4 Max and Ryzen. [MiB/s, raw samples and reproduction](../utf-as-v-simdutf.md).

The JSON structural corpus finds the closing root of complete documents using json-as. It compares scalar escape handling, carried GP escape masks, and SIMD bracket classification across V8, JavaScriptCore, and Wago. [Throughput and reproduction](json-as/structural).

The Boolean packed-lane corpus compares exact and borrow-based zero-lane tests in two SIMD-free scanners. [Throughput and reproduction](packed-zero).

The SIMD-free UTF-8 corpus compares as-simd’s direct SIMD translation with automatic packed-word lowering, utf-as’s handwritten SWAR validator, and plain SIMD. [Throughput and reproduction](utf-as/packed-words).

The native UTF-8 chunk corpus tests merged validation branches and ASCII probes on V8, JavaScriptCore and Wago. [Throughput and reproduction](utf-as/native-dirty).

The text statistics corpus fuses independent JSON and CSV byte counts and compares per-vector population counts, GP word counts, and batched SIMD counts. [Throughput and reproduction](text-statistics).

The UTF-8 byte-shift corpus compares the automatic carry schedule with handwritten validator loops and tests byte shifts in GF(256) recovery. [Throughput and reproduction](utf-as/byte-shift).

The text-mask corpus compares boolean SIMD tests and deferred lane masks in the full json-as typed parser and public utf-as validator. [Throughput and reproduction](text-masks).

The map-fusion corpus compares SIMD image and audio pipelines with handwritten fused loops and automatic fusion across V8, JavaScriptCore and Wago. It includes pipelines that write a buffer and compute its peak or sum. [Throughput and reproduction](map-fusion).

The independent-output corpus compares shared SIMD loads and mixed SIMD/GP schedules for image, audio, and complex sample outputs. [Build and reproduction](map-fanout).

The rotate-chain corpus compares plain SIMD, handwritten GP, and automatic mixed schedules for 64-bit rotate and multiply operations. [Throughput on V8, JavaScriptCore, and Wago](alu-mix/rotations).

The ChaCha20 corpus compares plain SIMD, paired rounds, and two-block interleaving. It checks every schedule against OpenSSL and measures the automatic transform directly against handwritten interleaving. [Throughput and reproduction](chacha20).

The complete ChaCha20-Poly1305 corpus compares handwritten SIMD, automatic four-block vectorization, and interleaved SIMD cipher and GP authentication on V8, JavaScriptCore, and Wago. It measures opening and sealing end to end and includes partial groups. [Throughput and reproduction](chacha20-poly1305).

The bitmap corpus measures grouped SIMD, GP, and interleaved SIMD/GP schedules for RAID parity on all three engines. [Throughput and reproduction](bitmap).

The SWAR byte-count corpus measures direct packed classifiers for eleven scanners in the full 24-program cohort. [V8, JavaScriptCore and Wago results](swar-byte-counts).

The captured-load corpus measures keeping immutable vector loads in integer words and compares three byte-reversal schedules. [SIMD-free throughput and reproduction](byte-permutations).

The packed lane arithmetic corpus compares signed magnitude, saturation, extrema, and constant thresholds using whole integer words. [Correctness checks and reproduction](word-lane-algebra).

The broadcast multiply corpus compares native SIMD, two-word SWAR and packed halfword gain, bias and color residuals on the same three engines. [Throughput and reproduction](broadcast-multiply).

The constant byte-dot corpus compares native SIMD, direct polyfills, and handwritten and automatically packed SWAR for five byte filters. [Throughput and reproduction](dot#packed-constant-coefficients-with-simd-disabled).

The wrapping-narrow corpus compares widened SIMD arithmetic against automatic narrowing fusion and handwritten SIMD at the original lane width. [Throughput and reproduction](wrapping-narrow).

The packed comparison corpus covers per-channel thresholds, exact PCM conversions, and comparisons that mix signed and unsigned lanes. [Builds and reproduction](extended-narrow-masks).

The saturating-gain corpus measures automatic fusion of widened PCM and luma gains into saturating operations at the original lane width. [Builds and measurements](saturating-mix/GAIN.md).
The difference-gate corpus tests direct comparisons for saturated luma, PCM, and depth differences in native SIMD and SWAR. [Builds and correctness checks](lane-clamp/difference-gates.md).
The conditional-gate corpus tests allocation-free SWAR stores selected by a scalar condition. [Kernels and allocation checks](lane-clamp/conditional-gates.md).

The widened-arithmetic corpus combines vector widens with multiplication and recognizes pairwise sums and signed dot products behind channel shuffles. [Throughput and reproduction](widened-arithmetic).

The frame-difference corpus compares native SIMD, direct polyfills, and automatic and handwritten SWAR for unsigned image and signed PCM residuals. [Throughput and reproduction](frame-difference).

The channel-shuffle corpus covers stereo interleave and extraction, PCM16, and luma-plus-alpha packing in native SIMD and SIMD-free builds. [Throughput and reproduction](channel-shuffle).

The threshold experiments use the installed utf-as decoder on complete documents. [V8, JavaScriptCore and Wago results](utf-as/threshold).

The UTF-8 validator experiment groups consecutive ASCII blocks in the upstream utf-as validation driver. [Complete-document rates and reproduction](utf-as/validator).

The utf-as length experiment groups clean words in the SIMD-free UTF-8 and UTF-16 length scans. [V8, JavaScriptCore and Wago rates](utf-length/swar-runs).

The utf-as decoder experiments compare scalar lane dispatch, SIMD bitmasks and tagged-field packing on ordinary documents and supplementary-heavy text. [Ryzen throughput and reproduction](utf-as/surrogate-mask).

The fixed-width decoder experiment batches long three-byte UTF-8 runs. The opt-in transform reached 1.70× the previous decoder on Ryzen V8 and 1.98× on Wago for dense CJK input. Complete multilingual HTML is measured separately. [Results and reproduction](utf-as/fixed-width).

The widening corpus compares a GP-dispatched SIMD prefix for supplementary characters and automatic widening of zero-padded SIMD shuffles. [Ryzen and M4 results](utf-as/widen-loads).

In the earlier folded-range run, the 24 independently compiled programs measured **1.78× plain SIMD on Ryzen/V8** and **1.75× on Ryzen/JavaScriptCore** at 64 KiB. With the x64 profile they reached 1.86× and 1.94× respectively. These figures are geometric means. In the installed utf-as encoder, grouped packing reached 2.76× plain SIMD on V8 and 1.82–1.94× on JavaScriptCore for ASCII input. [Full encoder results and build instructions](#grouped-packing-in-the-installed-utf-as-encoder).

### Current 24-program comparison

The revision-pinned cohort sweeps rebuild each source revision with its
engine-specific defaults and compare it with plain and handwritten SIMD.
[Current tuned rates](cohort#december-17-deployment-audit) ·
[Default ARM64 and AMD64 rates and replay commands](cohort#portable-default-on-m4-max-and-ryzen-5950x).

The earlier counted-mask experiment compiles all 24 programs into each module.
It selects new schedules for the eleven byte scanners and verifies
that the other thirteen function bodies are identical.
[Builds and measurements](batch-single).

These 64 KiB rates are geometric means across the 24 programs, in MiB/s of
input. The last column counts programs reaching 1.5× plain SIMD.

| Host | Runtime | Plain SIMD | Handwritten SIMD | as-simd | Programs ≥1.5× |
|---|---|---:|---:|---:|---:|
| Ryzen 7 7800X3D | V8 | 20,754 | 26,255 | 44,067 | 16 |
| Ryzen 7 7800X3D | JavaScriptCore | 19,911 | 36,838 | 42,853 | 15 |
| Ryzen 7 7800X3D | Wago | 14,704 | 25,222 | 28,583 | 23 |
| M4 Max | V8 | 19,586 | 26,678 | 51,553 | 11 |
| M4 Max | JavaScriptCore | 18,101 | 33,790 | 60,666 | 20 |
| M4 Max | Wago | 12,547 | 24,362 | 32,585 | 13 |

Each module's rate combines its medians from opposite execution orders.
The JavaScript comparisons use separate paired processes with a shared
control. Short-buffer and 1 MiB results are also available. The earlier
native-window capture isolates load reuse for horizontal filtering.
[Scanner results](batch-single), [Native window results](byte-windows#native-simd-load-reuse).

A follow-up ARM64 Wago run enabled end-relative indexing in five buffer
loops. Across all 24 programs at 64 KiB, it measured 33,066 MiB/s, up from
32,646 MiB/s with the prior transform and 12,442 MiB/s with plain SIMD.
Nineteen programs reached 1.5× plain SIMD in that paired run.
[Full follow-up](buffer-addressing#automatic-schedules).

Pairing the end-relative loads and stores raised throughput by another
6.7% across four two-input buffers at 64 KiB on ARM64 Wago. These four
programs averaged 1.55× plain SIMD and 1.29× the handwritten builds.
[Paired schedules and complete cohort](buffer-addressing#two-vector-groups-with-end-relative-addressing).

The Ryzen 7 7800X3D gave the following geometric means across all 24 programs. The last two columns count programs meeting each throughput threshold against plain SIMD. System snapshots recorded concurrent Helldivers 2 activity. Small differences near parity can be sensitive to this background load.

| Profile | Engine | vs plain SIMD | vs handwritten | ≥1.30× | ≥1.50× |
|---|---|---:|---:|---:|---:|
| Portable | V8 | 1.83× | 1.47× | 16 | 15 |
| Portable | JavaScriptCore | 1.85× | 1.03× | 18 | 13 |
| x64 | V8 | 1.92× | 1.55× | 16 | 15 |
| x64 | JavaScriptCore | 1.98× | 1.12× | 23 | 13 |

A fresh M4 Max run of the same 24 standalone programs used both module orders, the same Twitter input, and the host timing lock. System snapshots recorded Spotlight indexing and virtual-machine activity. These profiles select the target architecture and leave the engine unspecified.

| M4 profile | Engine | vs plain SIMD | vs handwritten | ≥1.30× | ≥1.50× |
|---|---|---:|---:|---:|---:|
| Portable | V8 | 1.69× | 1.24× | 15 | 11 |
| Portable | JavaScriptCore | 1.82× | 0.99× | 18 | 17 |
| ARM64 | V8 | 1.71× | 1.24× | 15 | 11 |
| ARM64 | JavaScriptCore | 1.83× | 0.99× | 18 | 17 |

Run `node corpora/loop-constants/individual.mjs build-arm64` after `build-current`, then pass `arm64` as the final argument to `current.sh` and `current-report.mjs` using the same arguments shown below. [M4 portable V8](results/arm64-current-portable-node-native-forward.jsonl), [M4 portable JSC](results/arm64-current-portable-bun-native-forward.jsonl), [M4 ARM64 V8](results/arm64-current-arm64-node-native-forward.jsonl), [M4 ARM64 JSC](results/arm64-current-arm64-bun-native-forward.jsonl).

With an explicit JavaScriptCore deployment hint, the same 24 Ryzen programs measured **1.94× plain SIMD and 1.10× handwritten** on portable, and **1.95× and 1.11×** on x64. On both profiles, 23 programs reached 1.30× plain SIMD and 12 reached 1.50×. Rebuild with `node corpora/loop-constants/individual.mjs build-jsc` and pass `hub jsc` after the output directory to the runner and report commands. [Ryzen portable](results/hub-current-portable-jsc-bun-native-forward.jsonl), [Ryzen x64](results/hub-current-x64-jsc-bun-native-forward.jsonl).

On M4, selecting JavaScriptCore reached **1.92× plain SIMD** on both the portable and ARM64 profiles. They measured **1.04× and 1.05× handwritten**, respectively. Both profiles reached 1.30× on 22 programs and 1.50× on 17. Use `arm64 jsc` to reproduce this run. [Portable](results/arm64-current-portable-jsc-bun-native-forward.jsonl), [ARM64](results/arm64-current-arm64-jsc-bun-native-forward.jsonl), [ARM64 vs handwritten](results/arm64-current-arm64-jsc-bun-hand-forward.jsonl).

The x64 profile beat plain SIMD on every program on both engines. Its slowest speedups were 1.11× on V8 and 1.21× on JavaScriptCore, both on horizontal morphology. Against handwritten code, the x64 profile reached parity or better on 19 programs on V8 and 15 on JavaScriptCore. The portable profile's largest shortfall against handwritten code was luma blending at 0.81× on V8 and 0.72× on JavaScriptCore. These runs measure the combined optimizer. The [mixed scheduling experiments](#automatic-gpsimd-scheduling) isolate the effect of using GP registers.

Each of the 24 programs has four independently compiled modules. Plain SIMD and the portable transform compile the same application source. The x64 build adds only `AS_SIMD_TARGET=x64`. The fourth module compiles the handwritten implementation without the transform. The build compares return values and memory across twelve block counts, including unaligned and overlapping inputs.

From the repository root with dependencies installed, build the programs and run both engines. Supply the same Twitter payload to both runs. On Hub, release the host reservation between engine runs and observe its handoff window.

```sh
npm run build:transform
node corpora/loop-constants/individual.mjs build-current
payload=build/twitter.min.json
atock -t bench -d as-simd-node -e 10m -- sh corpora/loop-constants/current.sh node "$payload" build/current-results
sleep 10
atock -t bench -d as-simd-bun -e 10m -- sh corpora/loop-constants/current.sh bun "$payload" build/current-results
node corpora/loop-constants/current-report.mjs "$payload" build/current-results
```

Each input is 64 KiB. Each process alternates module order across nine measured rounds after warmup. Reversing the two arguments in a fresh process gives a second estimate. The report combines the two order-specific median speedups using their geometric mean and weights all programs equally. To verify the checked-in measurements against rebuilt modules and the payload, run `node corpora/loop-constants/current-report.mjs`.

### Full 24-program cohort on Wago

This run uses one module per profile, each containing all 24 programs. The runner checks scalar results and the complete output buffer against plain SIMD. The figures are geometric means of per-program rates calculated from both module orders at 64 KiB on the Ryzen 7 7800X3D.

| Profile | vs plain SIMD | vs handwritten | ≥1.30× | ≥1.50× |
|---|---:|---:|---:|---:|
| Portable | 1.67× | 1.01× | 18 | 14 |
| x64 | 1.85× | 1.12× | 24 | 16 |
| x64 with Wago hint | 1.84× | 1.11× | 24 | 15 |

The x64 profile ranged from 1.33× to 3.28× plain SIMD. JSON escape counting increased from 13,755 to 28,375 MiB/s, and JSON whitespace classification increased from 11,004 to 27,772 MiB/s. These benchmark rates apply to the respective kernels. [Forward samples](results/hub-wago-applications-forward.jsonl), [reverse samples](results/hub-wago-applications-reverse.jsonl).

The current x64 Wago profile uses a larger loop group for PCM mixing and luma blending at 4 KiB and above. The earlier build below retains the original four-vector schedule for reproduction. [Current Wago results and size sweep](stream-cursors).

The ARM64 Wago profile reuses neighboring vectors in three-tap byte filters, selects single-table byte permutations, and schedules independent memory streams in descending offset order within each group. The 24-program geometric mean reached 2.40× plain SIMD at 64 KiB and 2.64× at 1 MiB, with 13 and 21 programs reaching 1.5× at the respective sizes. [Byte filter timings](byte-windows#arm64-wago-profile), [complete ARM64 Wago cohort](stream-cursors#descending-access-order).

Run `npm run build:transform && sh corpora/applications/wago-build.sh`. Build the stream runner using the [Wago setup](stream-order#reproduce), pass `build/corpora/wago-applications` as the module directory and add `cohort` as the final argument. The recorded revision is `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Run both orders under the host lock and save the outputs as `hub-wago-applications-forward.jsonl` and `hub-wago-applications-reverse.jsonl`. Run `node corpora/applications/wago-report.mjs build/twitter.min.json` against the archived receipts to verify the rebuilt module digests and calculate all rates.

### Earlier baselines

Under Node/V8, the original 24-program, 64 KiB cohort measured **1.29×** plain SIMD on the Ryzen 7 7800X3D and **1.52×** on the Apple M4 Max, using the geometric mean of the per-program median throughput ratios. The Mac coordination document records a power-saving configuration. The additional scanner, buffer and owned-model experiments below have their own baselines. [AMD64 samples](results/hub-complement-index-native.jsonl), [ARM64 samples](results/arm64-byte-range.jsonl).

In Bun 1.3.14 (JavaScriptCore) on the same Ryzen, selecting `AS_SIMD_ENGINE=jsc` with `AS_SIMD_TARGET=x64` reached **1.97× plain SIMD** and **1.07× handwritten**. [Plain SIMD](results/hub-merge-bun-native.jsonl), [handwritten](results/hub-merge-bun-handwritten.jsonl).

Without engine-specific scheduling, the same x64 Wasm module measured **1.79× plain SIMD** in two 64 KiB runs, and **0.97× handwritten**. At 1 MiB and 16 MiB it reached 1.71× and 1.66× plain SIMD. The portable module measured 1.46× at 64 KiB. [Initial run](results/hub-jsc-native.jsonl), [repeat](results/hub-jsc-size-65536.jsonl), [handwritten](results/hub-jsc-handwritten.jsonl), [1 MiB](results/hub-jsc-size-1048576.jsonl), [16 MiB](results/hub-jsc-size-16777216.jsonl), [portable](results/hub-jsc-index-portable.jsonl).

On the same Ryzen, adding only `--transform ./transform` to the SIMD build, with no target environment variable, measured **1.17×** plain SIMD across the 24 programs. This default build was byte-identical to the explicit portable build. [Default target samples](results/hub-default-target.jsonl).

For the recorded modules use AssemblyScript 0.28.20 and TypeScript 5.9.3. From the repository root, `npm install --no-save --package-lock=false assemblyscript@0.28.20 typescript@5.9.3` selects those compiler versions. The json-as and utf-as adapters below give their upstream revisions. Each benchmark host must use its own timing lock. Verify a rebuilt module pair against a receipt with the following command, substituting the matching filenames for other programs.

```sh
shasum -a 256 build/corpora/index-native.wasm build/corpora/index-x64.wasm
node -p 'JSON.parse(require("fs").readFileSync("corpora/results/hub-complement-index-native.jsonl","utf8").split("\n")[0]).moduleSha256'
```


The applications module exports 24 kernels. The input classifier kernels return counts. The image, audio, bitmap and numeric kernels write output spans. The separate handwritten JSON scanner unrolls four blocks and skips mask extraction when a group contains no escapes.

For a paired throughput run, supply a JSON payload file and use `atock` to reserve an exclusive benchmark slot. On the local Mac, for example,

```sh
atock -t bench -d "as-simd: corpus" -e 10m -- node corpora/applications/run.mjs build/corpora/index-native.wasm build/corpora/index-arm64.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json
```

Each JSON line records per-round baseline and candidate milliseconds and the median paired throughput ratio. The harness checks return values and output buffers before timing. The payload supplies bytes for these kernel experiments. A full parser or transcoder benchmark exercises additional code paths.

For the handwritten comparison use `node corpora/json-scan/run.mjs build/corpora/index-arm64.wasm build/corpora/hand-native.wasm` under the timing lock. This runner uses a deterministic byte distribution and checks counts against a scalar oracle.

The utf-as adapter compiles the actual conversion kernels from a sibling checkout. The initial run used utf-as revision `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. Set `UTF_AS_DIR` to use another path. Run `sh corpora/utf-as/build.sh`, then run `node corpora/utf-as/run.mjs build/corpora/utf-native.wasm build/corpora/utf-arm64.wasm` under the host lock. The runner checks both transfer lengths and every output byte against Node's UTF encoders.

The json-as adapter imports the library from a sibling `json-as` checkout. Run `sh corpora/json-as/build.sh` and compare e.g. `node corpora/json-as/run.mjs build/corpora/json-native.wasm build/corpora/json-x64.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json` under the timing lock. It runs strict validation and quotes the whole input as a JSON string, checking the latter against JavaScript. Both builds include the json-as transform. The initial checkout revision was `6714ad630d129b00c2d8f9d9964daf49fd88419a`.

Independent scalar integer and vector instructions can use different execution resources in the same cycle. Dependencies, register transfers, and shared load/store bandwidth determine whether splitting a particular loop helps. Floating-point and vector operations can share execution resources, so a three-way split needs measurements on the deployment CPU and engine. AMD's Zen 4 core diagram shows the integer and floating-point schedulers and their execution units. [AMD architecture diagram](https://www.amd.com/content/dam/amd/en/documents/products/processors/ryzen-threadripper/amd-ryzen-threadripper-pro-workstation-raising-the-bar-white-paper.pdf#page=5).

The mixed bitmap experiment compares four interleaved scalar and vector blocks to plain SIMD on valid buffers. Use the applications runner with `mixed-native.wasm` and `mixed-bitmap.wasm`. The scalar version issues two separate stores per scalar block. The optimizer preserves full-width stores.

Initial per-round measurements are in `results/`. The 24-kernel runs used the first 64 KiB of the json-as Twitter payload (fixture SHA-256 `584c28f40d3e00dd6aed43b80cec9f8df9e5c2c9967320f9c41c881fd02c4392`) as the beginning of the input buffer. The ARM64 host's coordination document records a power-saving configuration. Hub uses a Ryzen 7 7800X3D. The byte-set, mask, unroll and stride files isolate individual experiments. The stride revision combines pointer updates in the unrolled loop.

For owned model parsing and serialization, run `node corpora/json-as/build-models.mjs twitter` after building the transform. The generator uses the upstream classic workload manifest and model declarations. Omit the model argument to build the whole manifest. Run the following under the host lock for timing, or append `--verify` for correctness alone.

```sh
node corpora/json-as/models.mjs build/corpora/models/twitter-native.wasm build/corpora/models/twitter-portable.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json
```

The upstream Python model oracle checks every field, optional default and wide integer. The runner also requires identical serialized bytes between builds and retains eight owned outputs during measurement.

### Recorded target-specific results

Each figure below is the geometric mean of the 24 per-kernel median throughput ratios on the 64 KiB workload. The paired modules were produced with the transform at `9ae3312`, AssemblyScript 0.28.20 and `-O3`. The scheduled results include the input and module hashes in each record.

| Deployment target | Runtime | Geometric mean | Fastest kernel |
| --- | --- | ---: | --- |
| ARM64 | Node 26.4.0 | 1.54× | URI classification, 4.52× |
| AMD64, Ryzen 7 7800X3D | Node 26.10.0 | 1.20× | URI classification, 1.78× |

See [ARM64 samples](results/arm64-scheduled.jsonl) and [AMD64 samples](results/hub-scheduled.jsonl) for every kernel, including ties and regressions. The cohort contains 11 text classifiers and 13 buffer kernels.

On Hub, the automatically lowered and unrolled ASCII block counter measured 1.22× the throughput of the hand-written two-word SWAR version. The earlier mixed SIMD/SWAR bitmap experiment measured 0.76× plain SIMD. The owned Twitter model measured 1.06× for parsing and 1.03× for serialization. utf-as ranged from 1.00× to 1.03× across four conversions. These application measurements used earlier transform revisions during development. [Handwritten comparison](results/hub-handwritten.jsonl), [owned model](results/hub-owned-twitter.jsonl), [utf-as](results/hub-utf.jsonl).

The applications runner accepts an optional fourth argument for bytes per input span (default 65536). For example, pass `16777216` for 16 MiB streams. It scales calls per round to process approximately 32 MiB and records the payload size and call count. Later harness revisions also record a host load snapshot and, on macOS, the power source. The initial scheduled samples lack those environmental snapshots.

On the same Ryzen host, the 24-kernel geometric mean was 1.19× at 1 MiB and 1.13× at 16 MiB per stream. At 16 MiB, luma blending measured 0.85× and bitmap difference 0.89×. These working-set results qualify the 64 KiB gains. [1 MiB samples](results/hub-1mib.jsonl), [16 MiB samples](results/hub-16mib.jsonl).

The separate `pixels` and `dot` programs exercise widening loads and arithmetic on packed samples. On Hub, the scheduled 8-to-10-bit luma conversion measured [1.16× plain SIMD](results/hub-pixels.jsonl). For the signed 8-bit feature and weight kernel, the optimizer proved that each 16-bit intermediate fits and emitted a widening dot product. It measured [1.35× the multiply/add implementation](results/hub-dot-expand.jsonl) and [1.07× the handwritten dot implementation](results/hub-dot-hand.jsonl). All use the applications runner and the 64 KiB setting. These experiments are separate from the original 24-program aggregate.

The [luma widening comparison](pixels) measures stock SIMD, handwritten SIMD,
and the as-simd paths with and without SIMD on V8, JavaScriptCore, and Wago.

With Relaxed SIMD enabled, a separate byte-dot rule fuses paired
halfword dots and accelerates the Adler-32 checksum in the full zlib
encoder. The AMD64 Wago profile lowers explicit byte dots with proven
coefficient bounds to standard halfword SIMD.
[Source, throughput, and architecture presets](dot).

With masked-range synthesis enabled, the 64 KiB AMD64 cohort measured 1.21× plain SIMD. The UTF-8 codepoint counter improved from 1.03× to 1.29× plain SIMD. The compiler tests each possible byte before discarding an irrelevant input bit and uses a signed comparison for contiguous or wrapping ranges. [Paired measurements](results/hub-byte-range.jsonl).

A repeat of the AMD64 range experiment measured 1.20× for the cohort and 1.29× for the UTF-8 counter. [Samples with exact module hashes](results/hub-byte-range-final.jsonl). On ARM64 the scheduled pixel conversion measured 1.10×. The experimental fused dot kernel measured 0.94× plain SIMD and 1.00× the handwritten dot implementation. Dot fusion is therefore enabled only for the x64 target. The ARM64 build now produces a module identical to plain SIMD for this dot kernel. [Pixels](results/arm64-pixels.jsonl), [dot against plain](results/arm64-dot-expand.jsonl), [dot against handwritten](results/arm64-dot-hand.jsonl).

The AMD64 owned-model measurements use the x64 transform target and each model's minified upstream payload. Each pair passes the upstream model oracle before timing.

| json-as model | Parse | Serialize |
| --- | ---: | ---: |
| [Canada](results/hub-owned-canada-x64.jsonl) | 1.00× | 1.05× |
| [CITM catalog](results/hub-owned-citm-x64.jsonl) | 1.05× | 1.03× |
| [Twitter](results/hub-owned-twitter-x64.jsonl) | 1.04× | 1.02× |

To inspect the generated machine code on Node 26, compile the corpus and run the following on the deployment CPU. On Hub, the optimized dot body contained `vpmaddwd` without the baseline's `vpmullw`. The optimized ASCII block counter used `orq` and `testq` for the sign test. This disassembly identifies instruction selection. The timing files report throughput.

```sh
node --no-liftoff --no-wasm-lazy-compilation --print-wasm-code \
  -e 'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))' build/corpora/dot-x64.wasm
```

The repeat ARM64 24-kernel run with range synthesis measured 1.52× plain SIMD at 64 KiB. [ARM64 measurements](results/arm64-byte-range.jsonl).

The `bitmap` corpus isolates the scalar fallback on the same AMD64 host. The modules export the runtime so the runner can pin their buffers. The 64 KiB tests used 16 calls per round. To reproduce, run `sh corpora/build.sh`, then run the applications runner with `bitmap-swar-0.wasm` (ordinary fallback), `bitmap-swar-1.wasm` (word fusion), the Twitter payload path and `65536 1048576`. Repeat with `bitmap-native.wasm` as the baseline to compare against hardware SIMD.

| Program | Fused vs ordinary SWAR | Fused SWAR vs plain SIMD |
| --- | ---: | ---: |
| Bitmap selection | 133.62× | 0.55× |
| Bitmap difference | 119.99× | 0.58× |
| RAID parity | 146.45× | 0.41× |

The ordinary fallback allocates managed objects for intermediate vectors. Word fusion keeps both halves in Wasm integer locals. The pure SIMD version remains faster on this host. [Fallback comparison](results/hub-word-fusion.jsonl), [hardware SIMD comparison](results/hub-word-vs-simd.jsonl).

For the handwritten SWAR reference, build `corpora/bitmap/hand.ts` with the corpus script and compare `bitmap-hand.wasm` to `bitmap-swar-1.wasm` using the default 32 MiB per round. The automatic fallback matched the handwritten two-word implementation on all three programs to two decimal places. [Handwritten reference comparison](results/hub-word-vs-hand.jsonl).

On Hub, extending word fusion to typed lane arithmetic and floating-point operations brought the 24-kernel scalar fallback to 6.09× the throughput of the same fallback compiled with `AS_SIMD_WORD_EXPRESSIONS=0`. Saturating PCM mix improved 30.68× and floating-point gain improved 52.22×. This experiment still left the text classifiers allocating intermediate vectors. For reproduction, compare `index-swar-unfused.wasm` and `index-swar.wasm` with the applications runner, 65536 bytes and 1048576 bytes per round. [SWAR comparison](results/hub-lane-fusion.jsonl), [plain SIMD comparison](results/hub-lane-vs-native.jsonl).

Extending the same pass to bitmask and Boolean reductions brought the full 24-kernel fallback to 14.48× the unfused fallback. The eleven text classifiers ran 4.40–10.24× faster than the unfused versions. Across all 24 programs the fused fallback reached 0.065× plain hardware SIMD on Hub. The baseline, input size and round size were the same as in the typed-lane experiment. [Fused versus unfused SWAR](results/hub-reduced-words.jsonl), [fused SWAR versus plain SIMD](results/hub-reduced-words-vs-native.jsonl).

The `utf-length` kernel combines two UTF-16 lane counts into a UTF-8 byte length for BMP text without surrogates. On Hub it measured 1.37× plain SIMD and 1.02× handwritten packed SIMD. The x64 transform packs sixteen sign bits with signed narrowing and counts them together. [Plain comparison](results/hub-bmp-length.jsonl), [handwritten comparison](results/hub-bmp-length-hand.jsonl).

The upstream `utf8_length_from_utf16` function handles surrogate pairs and ASCII shortcuts. Measured against upstream plain SIMD on the same host, throughput ratios were 0.99× on ASCII, 1.15× on multilingual BMP text and 1.13× on text containing supplementary characters. With the rest of the transform enabled in both builds, turning on just the mask-count pass yielded 1.00×, 1.16× and 1.13×, respectively. The runner checks each result against Node's UTF-8 encoder. [Plain comparison](results/hub-utf-length.jsonl), [isolated pass](results/hub-utf-length-isolated.jsonl).

Run `sh corpora/utf-as/build.sh`, then run `node corpora/utf-length/run.mjs build/corpora/length-native.wasm build/corpora/length-x64-1.wasm` under the host lock. Use `length-x64-0.wasm` as the first module to isolate the pass.

### First-match scans

The x64 pass tests four 16-byte blocks together, then uses the original loop to locate the matching lane. It checks the memory bounds before reading ahead. The first-block probe avoids most of the overhead when the input starts with a match. With 64 KiB spans on Hub, throughput relative to plain SIMD was:

| Scan | Match at beginning | Match halfway through | No match | No match vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| JSON quote | 1.01× | 1.13× | 1.14× | 1.00× |
| Non-ASCII byte | 1.00× | 2.41× | 2.32× | 1.01× |
| UTF-16 NUL | 1.01× | 2.33× | 2.20× | 1.00× |

The 64-byte cases measured 0.97–1.01× plain SIMD. [All paired samples](results/hub-first-match.jsonl), [handwritten comparison](results/hub-first-match-hand.jsonl). Run `sh corpora/build.sh` then compare `build/corpora/first-match-plain.wasm` and `build/corpora/first-match-x64.wasm` using `node corpora/first-match/run.mjs` under the host lock. The build checks every match position on unaligned spans and verifies that an early match can return before a later out-of-bounds block.

The json-as comparison calls its actual UTF-16 string decoder at revision `303cab3377a6e383bdaa84df492fa0da6baa7652`. Long plain strings and strings with an early or late escape measured 1.14–1.15× plain SIMD. Short strings measured 1.01× and strings with frequent escapes measured 0.99×. Run `sh corpora/json-as/build.sh`, then `node corpora/first-match/json-string.mjs build/corpora/json-string-native.wasm build/corpora/json-string-x64-1.wasm` under the lock. Select `json-string-x64-0.wasm` for the baseline to isolate the pass. [Plain comparison](results/hub-json-string-scan.jsonl), [isolated pass](results/hub-json-string-scan-isolated.jsonl).

Set `AS_SIMD_SCAN_GROUP=8` or `16` when building the x64 variants to reproduce the wider grouping experiment. For long non-ASCII misses on Hub the sixteen-block groups gained another 7% over four blocks. Long quote misses fell by 4%, and the wider groups gave no consistent gain in json-as. Four blocks remain the default. [Eight-block scans](results/scan-width-8.jsonl), [sixteen-block scans](results/scan-width-16.jsonl), [eight-block json-as](results/json-width-8.jsonl), [sixteen-block json-as](results/json-width-16.jsonl).

Packing adjacent UTF-16 blocks before comparing them improved both upstream json-as scanners. The compiler proves that every needle is in the byte range 1–254 so signed-to-unsigned saturating narrowing cannot introduce a false match. A scanner that encounters an escape can restart grouped scanning once it reaches another clean block.

| json-as input | Decode string vs plain SIMD | Find token end vs plain SIMD |
| --- | ---: | ---: |
| Short | 1.07× | 0.99× |
| Long plain | 1.42× | 2.04× |
| Early escape | 1.33× | 1.99× |
| Late escape | 1.30× | 2.02× |
| Frequent escapes | 1.01× | 1.02× |

These samples use the same json-as revision and host as the four-block experiment. Decoding creates an AssemblyScript string. The token scan returns an end pointer and the test checks that it stops before the following comma. [Decode samples](results/hub-json-string-packed.jsonl), [token samples](results/hub-json-token-packed.jsonl). Isolating packing yielded 1.25× on long plain string decoding, and isolating scan restart yielded 2.01× for token scanning after an early escape. [Packing isolation](results/hub-json-string-packing-isolated.jsonl), [scan restart isolation](results/hub-json-token-resume-isolated.jsonl).

Build both adapters with `sh corpora/json-as/build.sh`. Use the string decoder command above for decoding. Run `node corpora/first-match/json-string.mjs build/corpora/json-token-native.wasm build/corpora/json-token-x64.wasm --token` under the host lock for token scanning. Set `AS_SIMD_PACK_SCANS=0` to disable the narrowing rule independently of scan grouping.

At transform revision `7712792`, the upstream json-as owned-model runner on Hub checked complete models against the upstream oracle. Twitter parsing measured 1.07× and serialization 1.04× plain SIMD. Canada measured 1.00× and 1.05×. CITM catalog measured 1.00× and 1.02×. These measurements use all fields and include allocation and serialization work outside the string scanners. [Twitter](results/hub-owned-twitter-scans.jsonl), [Canada](results/hub-owned-canada-scans.jsonl), [CITM catalog](results/hub-owned-citm_catalog-scans.jsonl).

On AMD64 the compiler can move unsigned thresholds onto the lane sign bit with a saturating add or subtract when the only consumer is a bitmask. In utf-as this brought UTF-8 byte-length throughput to 1.25× on BMP text, 1.17× on supplementary text and 1.00× on ASCII against plain SIMD. [Upstream comparison](results/hub-utf-length-threshold.jsonl), [isolated threshold rule](results/hub-utf-length-threshold-isolated.jsonl). The 24-program 64 KiB geometric mean measured 1.22× plain SIMD. JSON escape counting gained 14% against the previous transform. Use `AS_SIMD_SIGN_THRESHOLDS=0` to isolate this pass. [Full cohort](results/hub-cohort-threshold.jsonl), [isolated corpus samples](results/hub-cohort-threshold-isolated.jsonl).

A V8 statistical profile of 4,000 owned Twitter parses on Hub attributed 265 of 1,708 samples to the generated TweetUser reader and 264 to the string reader. The collector's sweep interrupt accounted for 224 samples and its visitor for 127. Unlinking collector objects accounted for 73 samples. TLSF block insertion and removal accounted for another 177. This profile measures where execution time was sampled. It does not measure execution-port utilization. [Per-function counts and binary hash](results/hub-twitter-parse-profile.json).

To reproduce the profile, set `AS_SIMD_MODEL_WAT=1` when running the model builder. Run these commands on the deployment host using its timing lock for the capture. Use the import and function declaration order in the matching WAT to resolve V8's Wasm function indices.

```sh
atock -t bench -d "as-simd: Twitter parse profile" -e 10m -- \
  node --prof --no-logfile-per-isolate --logfile=build/twitter-parse.v8.log \
  corpora/json-as/profile-model.mjs build/corpora/models/twitter-x64.wasm \
  ../json-as/assembly/__benches__/payloads/twitter.min.json parse
node --prof-process build/twitter-parse.v8.log > build/twitter-parse.txt
```

A handwritten escape counter tried four independent byte-lane accumulators and combined 64 blocks before reducing to a scalar sum. On the Ryzen it reached 0.95× plain SIMD and 0.84× the x64 optimizer on uniformly distributed bytes. This schedule stays experimental. Compare `index-native.wasm` or `index-x64.wasm` to `blocked-native.wasm` with `corpora/json-scan/run.mjs`. [Plain comparison](results/hub-block-count-plain.json), [optimizer comparison](results/hub-block-count-auto.json).

### Whole-buffer copy and fill

The ARM64 profiles also fold [backward copies and fills](bulk-memory)
into bulk-memory operations.

Three additional programs copy a span, zero a span and fill it with a byte. The transform recognizes ordinary counted loops using `v128.load`, `v128.store` and `i8x16.splat`. At 1 KiB and above it can use the engine's bulk-memory fast path. It checks both bounds and the direction of overlapping copies so observable writes on a trap still match the source. Shared memories retain their vector access order.

| Ryzen 7 7800X3D | Copy | Clear | Fill |
| --- | ---: | ---: | ---: |
| 64 B vs plain SIMD | 0.92× | 0.95× | 1.30× |
| 256 B vs plain SIMD | 0.92× | 0.95× | 1.21× |
| 4 KiB vs plain SIMD | 1.60× | 1.49× | 1.57× |
| 64 KiB vs plain SIMD | 1.55× | 2.13× | 2.22× |
| 64 KiB vs handwritten bulk operation | 1.00× | 0.98× | 1.00× |

Build and verify with `sh corpora/bulk-memory/build.sh`. Run `node corpora/bulk-memory/run.mjs build/corpora/bulk-native.wasm build/corpora/bulk-x64.wasm` under the host lock. For the handwritten comparison use `bulk-hand.wasm` first. The original 24-program geometric mean excludes these three programs. [Paired measurements](results/hub-bulk-memory.jsonl), [handwritten comparison](results/hub-bulk-memory-hand.jsonl).

Varying loop unrolling alone on the 24-program Ryzen cohort gave geometric means of 0.974×, 1.001× and 1.002× the four-iteration default for factors of two, eight and sixteen. Sixteen helped buffer kernels by 1.3% on average and cost text kernels 1.1%. The default stays at four. Set `AS_SIMD_UNROLL_FACTOR` when compiling to repeat the comparison. [Two vs four](results/hub-unroll-2-vs-4.jsonl), [eight vs four](results/hub-unroll-8-vs-4.jsonl), [sixteen vs four](results/hub-unroll-16-vs-4.jsonl).

To check the published module hashes from a clean build, use the pinned compiler versions above and place json-as at `303cab3377a6e383bdaa84df492fa0da6baa7652` and utf-as at `ed2a0b277ac90850c644b6d5f99c4f6c139a0345` in sibling directories. With their dependencies and transforms built, run the following from the as-simd repository root.

```sh
sh corpora/rebuild.sh
```

The rebuild verifies both Wasm hashes on every registered receipt. For full-cohort runs it also checks the 24 export names and recalculates the median from each set of nine paired timings. To print the per-program ratios, geometric mean and counts meeting the 1.30× and 1.50× goals, run `node corpora/report.mjs corpora/results/hub-merge-bun-native.jsonl corpora/results/hub-complement-index-native.jsonl corpora/results/arm64-byte-range.jsonl`. The report also accepts fresh output from the applications runner.

On AMD64, scheduling the saved inputs and the synthesized byte predicate together let the loop unroller handle the remaining text classifiers. The 24-program geometric mean reached 1.23× plain SIMD. UTF-8 codepoint counting measured 1.45×, canonical DNA base counting 1.52× and CSV scanning 1.50×. [Full cohort](results/hub-cohort-table-schedule.jsonl), [isolated scheduling change](results/hub-table-schedule-isolated.jsonl).

With the same AMD64 modules at larger working sets, the 24-program geometric mean was 1.21× at 1 MiB and 1.18× at 16 MiB. At 16 MiB RAID parity measured 0.93×, bitmap difference 0.95× and luma blend 0.95×. Pass the stream size in bytes as the fourth argument to the applications runner. [1 MiB samples](results/hub-table-schedule-1mib.jsonl), [16 MiB samples](results/hub-table-schedule-16mib.jsonl).

The M4 Max automatic bulk-memory pass reached 1.91× for copying, 3.50× for clearing and 1.67× for filling at 64 KiB versus plain SIMD. All three were within 1% of the handwritten bulk operations. At 64 bytes the three measured 0.99–1.02× plain SIMD. The host reported AC power and the coordination document records a power-saving configuration. [ARM64 samples](results/arm64-bulk-memory.jsonl), [handwritten comparison](results/arm64-bulk-memory-hand.jsonl).

For scalar-only deployments, the compiler can reuse storage for a loop's `v128.load` when it proves every reader consumes its words without retaining the vector. Each recursive invocation owns its own storage. On the Ryzen the 24-program scalar throughput improved 1.66× over the previous fused fallback. The eleven classifiers improved 1.76–4.43×. The full cohort reached 23.89× the unfused scalar implementation and 0.109× plain hardware SIMD. Rebuild with `sh corpora/build.sh` and compare `index-swar-boxed-loads.wasm` to `index-swar.wasm` with the applications runner, using 65536 bytes per span and 1048576 bytes per round. [Isolated comparison](results/hub-swar-load-reuse.jsonl), [unfused scalar baseline](results/hub-swar-reuse-vs-unfused.jsonl), [hardware SIMD baseline](results/hub-swar-reuse-vs-simd.jsonl).

On the M4 Max, opt-in grouped scanning measured 1.34× plain SIMD for decoding a long plain string and 1.70–1.71× for finding a long token boundary on plain and sparsely escaped text. With frequent escapes, token scanning fell to 0.86×. Spotlight indexing was active during both captures. These preliminary results leave grouped scanning opt-in on ARM64. The json-as build script produces `json-string-arm64-grouped.wasm` and `json-token-arm64-grouped.wasm` with `AS_SIMD_GROUP_SCANS=1`. Use the corresponding native module as the baseline with the string runner. [Decode samples and host snapshot](results/arm64-grouped-json-string.jsonl), [token samples and host snapshot](results/arm64-grouped-json-token.jsonl).

### Reversing fixed-size records

The `packed-records` program snapshots 16-byte records into a `StaticArray<v128>` returned by a private factory and writes them out in reverse order. The same program handles overlapping and disjoint spans. In the scalar build the transform keeps the array inline and moves both halves of each record without allocating a vector object.

On the Ryzen 7 7800X3D at 64 KiB, the x64 transform build reached **1.58× plain hardware SIMD** and **0.95× handwritten two-word SWAR**. The compiler inlines the array bounds check and transfers a native vector directly. Disabling only this pass gave a 1.59× ratio in favor of fusion. [Native SIMD comparison](results/hub-record-simd.jsonl), [isolated native transfer lowering](results/hub-record-simd-isolated.jsonl), [native versus handwritten](results/hub-record-simd-vs-hand.jsonl).

Compiling the same source for scalar-only engines reached **1.34× plain hardware SIMD**, 39.75× the scalar build with direct transfers disabled and 0.79× handwritten SWAR. This is an additional workload outside the original 24-program mean. [Scalar versus plain SIMD](results/hub-record-vs-native.jsonl), [isolated scalar transfer lowering](results/hub-record-transfers.jsonl), [scalar versus handwritten](results/hub-record-vs-hand.jsonl).

Run `sh corpora/packed-records/build.sh` to build all six variants and check a byte-by-byte oracle on unaligned and overlapping buffers. Under the host lock, run `node corpora/applications/run.mjs build/corpora/records-native.wasm build/corpora/records-x64.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json 65536 33554432` for the native transform comparison. Substitute `records-swar-1.wasm` for the second module to reproduce the scalar-versus-native comparison.

### Rotated byte thresholds

On AMD64 the transform recognizes predicates whose 256-byte truth table can be split into sixteen rows, each containing a prefix or suffix of matches. It tries rotating the row boundaries and uses a SIMD lookup to obtain a byte bias. Adding the bias puts membership in the sign bit. For a vector-valued predicate the transform expands the sign to the full lane mask.

On Hub, hexadecimal classification measured 1.56× plain SIMD, 1.43× the previous optimizer and 1.18× a handwritten four-block case-folding implementation. The original 24-program geometric mean measured 1.25× plain SIMD at 64 KiB, 1.24× at 1 MiB and 1.19× at 16 MiB. Set `AS_SIMD_ROW_THRESHOLDS=0` to isolate this change. [64 KiB cohort](results/hub-row-threshold-native.jsonl), [isolated rule](results/hub-row-threshold-isolated.jsonl), [handwritten comparison](results/hub-row-threshold-vs-hand.jsonl), [1 MiB cohort](results/hub-row-threshold-1mib.jsonl), [16 MiB cohort](results/hub-row-threshold-16mib.jsonl).

A separate scheduling experiment combined the 16-bit masks from two blocks before population counting. Across ten text classifiers its geometric mean was 0.995× counting the two masks independently. The transform keeps separate counts for this pattern. The corpus build generates both AssemblyScript variants from the original classifier predicates. Compare `mask-separate.wasm` to `mask-paired.wasm` using the applications runner. [Paired samples](results/hub-paired-byte-masks.jsonl).

### UTF-16 classification before mask extraction

The x64 transform recognizes two counts of the same halfword predicate. It packs the inputs with signed saturation, classifies all sixteen bytes together, and extracts one mask for the population count. Comparisons with constants from −127 through 126 preserve their truth values in both signed and unsigned order. The optimizer leaves wider constants and the saturation endpoints alone. The corpus checks both halves and the odd-block tail against a scalar oracle for all 65,536 UTF-16 values.

| Ryzen 7 7800X3D, 64 KiB | vs plain SIMD | vs transform with packing disabled | vs hand-packed SIMD |
| --- | ---: | ---: | ---: |
| JSON escapes | 1.94× | 1.90× | 1.00× |
| JSON whitespace | 2.82× | 2.74× | 1.05× |
| Hex digits | 3.59× | 3.47× | 1.27× |

These additional scans use the json-as Twitter payload encoded as UTF-16LE. The original 24-program mean excludes them. Each ratio is the median of nine paired rounds. [Plain SIMD](results/hub-utf16-classes-native.jsonl), [isolated rule](results/hub-utf16-classes-isolated.jsonl), [handwritten SIMD](results/hub-utf16-classes-hand.jsonl).

The [structural comparison corpus](utf16-classes/structural.md) checks a
separate rule for fusing comparisons on the original UTF-16 lanes.

From the repository root, rebuild and run the comparison under the measuring host's shared benchmark lock. Substitute `classes-isolated.wasm` or `classes-hand.wasm` for the first module to reproduce the other columns.

```sh
npm run build:transform
sh corpora/utf16-classes/build.sh
node -e 'const fs=require("node:fs"); fs.writeFileSync("build/corpora/twitter-utf16le.bin",Buffer.from(fs.readFileSync("../json-as/assembly/__benches__/payloads/twitter.min.json","utf8"),"utf16le"))'
atock -t bench -d as-simd-utf16-classes -e 10m -- \
  node corpora/applications/run.mjs build/corpora/classes-native.wasm \
  build/corpora/classes-x64.wasm build/corpora/twitter-utf16le.bin 65536 134217728
```

### Engine-assisted widening on Ryzen

Across the same 24 entry points, input and 128 MiB per round, the x64 transform measured 1.25× plain SIMD with default Node flags and 1.26× with V8's experimental 128-to-256-bit revectorization enabled for both modules. The optimizing-tier disassembly of the transformed module contained XMM instructions and no YMM operands. These runs do not establish a throughput benefit from 256-bit instruction selection. [Default engine](results/hub-revectorize-control.jsonl), [experimental engine](results/hub-revectorize.jsonl).

To reproduce, use the applications runner with `index-native.wasm index-x64.wasm`, the Twitter JSON payload, and `65536 134217728`. Run once with standard Node and once with `node --experimental-wasm-revectorize` under the host lock. Inspect the candidate with the disassembly command above, adding the same experimental flag.

### Batched byte counts across ten classifiers

On Ryzen at 64 KiB, four byte accumulators with a SIMD horizontal sum reached 0.91× the existing x64 transform across ten of the original text classifiers. Doing the horizontal sum with two extracted 64-bit SWAR words reached 0.92×. A control with the same 64-block outer loop and immediate mask population counts reached 0.97×. Every batched SWAR and SIMD classifier was slower than the optimizer. The fastest schedule for this cohort remains immediate mask extraction with the optimizer's normal loop unrolling.

Reproduce with `node corpora/byte-count/build.mjs` and `node corpora/byte-count/check.mjs` after the main corpus build. Use the applications runner with `byte-count-{masks,scalar,vector}.wasm` first, `index-x64.wasm` second, the Twitter payload, and `65536 134217728` under the host lock. The stored ratios express optimizer throughput divided by experiment throughput. [Immediate counts](results/hub-byte-count-masks.jsonl), [batched scalar reduction](results/hub-byte-count-scalar.jsonl), [batched vector reduction](results/hub-byte-count-vector.jsonl).

### Strength reduction for indexed vector buffers

Many SIMD programs access `src + offset` and `dst + offset` as a common byte offset advances. In an unrolled x64 loop, the compiler can construct a pointer for each invariant base and advance each pointer once per group. The per-iteration loads and stores keep their order. The original index remains available for other expressions, the tail, and code after the loop.

On Ryzen, the indexed versions of the original 13 buffer kernels reached **1.19×** plain SIMD with the transform, ranging from 1.11× to 1.30×. [Indexed plain-SIMD comparison](results/hub-cursors-plain.jsonl). Automatic cursor selection improved throughput by **1.09×** over the same x64 transform with `AS_SIMD_STREAM_CURSORS=0`. All thirteen improved in the capture, from 1.01× for thresholding to 1.17× for complex conjugation. The handwritten direct-pointer schedule and automatic schedule were within 1% in the geometric mean. These indexed versions reuse the original workloads and are reported separately from the original 24-program cohort. [Isolated rule](results/hub-cursors-offset.jsonl), [handwritten comparison](results/hub-cursors-hand.jsonl), [prior optimizer versus handwritten](results/hub-shared-offset.jsonl).

Run `node corpora/shared-offset/build.mjs` after compiling the transform. Use the applications runner with `shared-offset.wasm shared-cursors.wasm`, the Twitter payload, and `65536 134217728` under the shared lock. For the handwritten comparison use `shared-cursors.wasm index-x64.wasm` in that order.

### Unrolled loop counter experiment

Reserving the remainder before entering an unrolled loop lets its backedge decrement a group count and branch directly on zero. With `AS_SIMD_COUNT_GROUPS=1`, this schedule measured 0.996× the regular x64 transform across the 24 applications on Ryzen. The compiler keeps its ordinary block counter by default. To reproduce, feed `index-x64.wasm index-x64-groups.wasm`, the Twitter payload, and `65536 134217728` to the applications runner under the lock. [All paired samples](results/hub-count-groups.jsonl).

### Native transfers across module boundaries

The imported record workload allocates an array in one AssemblyScript module and passes it into two public functions in another module. On AMD64, an explicit `StaticArray<v128>` parameter gives the transform enough information to fuse checked reads and writes using the native 16-byte element layout. The optimized reversal measured 1.58× plain SIMD, 1.57× the x64 build with transfer fusion disabled, and 0.93× the handwritten two-word implementation. [Plain SIMD](results/hub-imported-records-native.jsonl), [isolated change](results/hub-imported-records-isolated.jsonl), [handwritten comparison](results/hub-imported-records-hand.jsonl).

Run `sh corpora/packed-records/build.sh`. The applications runner accepts `imported-records-native.wasm imported-records-x64.wasm` with the Twitter payload and `65536 33554432` under the host lock.

### Scheduling bounded windows in utf-as

The x64 loop unroller also accepts bounds such as `pos + 16 <= length`. It computes how many full groups fit using the distance from the original wrapped guard expression to the bound. For power-of-two group strides it derives a stop position once, compares against that position on the backedge, and retains the original loop for the tail.

On Ryzen, upstream `utf16_length_from_utf8` reached 1.03× plain SIMD on both multilingual BMP and supplementary-character UTF-8 input. Its ASCII-only path was already specialized upstream and measured 1.02×. In the opposite direction, `utf8_length_from_utf16` measured 1.24× on BMP, 1.17× on supplementary text and 1.00× on ASCII. [UTF-8 input](results/hub-utf-sentinel-native.jsonl), [direct backedge comparison](results/hub-utf-sentinel-window-1.jsonl), [UTF-16 input](results/hub-utf-sentinel-reverse.jsonl).

Run `sh corpora/utf-as/build.sh`, then use `node corpora/utf-length/run.mjs build/corpora/length-native.wasm build/corpora/length-x64-1.wasm --from-utf8` under the host lock. Omit the direction flag for UTF-16 input. Rebuilding with `AS_SIMD_WINDOW_LOOPS=0` or `AS_SIMD_WINDOW_SENTINEL=0` isolates the new loop shape and stop position. [Window without stop position](results/hub-utf-window-native.jsonl), [isolated window recognition](results/hub-utf-window-window-0.jsonl).

### Generic vector moves in a scalar-only build

The generic record workload calls `move<T>` from a separate module. When `T` is a vector, a load immediately consumed by a store can keep both words in registers. The compiler snapshots both halves before writing, preserves immediate offsets, and publishes the loaded high half for programs using the explicit SWAR pair API.

On Ryzen at 64 KiB, this reached **74.62×** the boxed generic fallback and **0.69×** same-source plain hardware SIMD. Against handwritten two-word SWAR it measured **0.95×** and **1.00×** in two runs. Both builds emitted identical Wasm instructions for the transfer function with AssemblyScript 0.28.20. A handwritten 16-byte `memory.copy` per transfer was slower by a factor of 1.31. [Boxed fallback](results/hub-generic-copy-swar-0.jsonl), [plain SIMD](results/hub-generic-copy-native.jsonl), [handwritten](results/hub-generic-copy-hand.jsonl), [handwritten repeat](results/hub-generic-copy-hand-repeat.jsonl), [bulk operation](results/hub-generic-copy-bulk.jsonl).

Run `sh corpora/generic-memory/build.sh` after compiling the transform. Use the applications runner with `generic-swar-1.wasm` second and the Twitter payload at 65,536 bytes. Use `generic-swar-0.wasm` first and 1 MiB per round for the boxed comparison. For plain SIMD, handwritten SWAR and the bulk operation use `generic-native.wasm`, `generic-hand.wasm` and `generic-bulk.wasm` first with 128 MiB per round. The handwritten repeat used 256 MiB per round.

### Installed utf-as dependency

Run `sh corpora/utf-as/build-installed.sh` with the pinned sibling utf-as checkout. The script creates a consumer in the build directory, imports the two transcoders using the package name, and invokes the optimizer using `--transform as-simd`. The dependency has its own older installation of as-simd. Injected imports resolve from the application so the native optimizer and scalar fallback both use the matching transform helpers.

All three consumer builds matched Node's encoding lengths and output bytes for ASCII and multilingual text in both directions. On Ryzen the x64 optimizer reached 1.03× plain SIMD on multilingual UTF-8 decoding and 0.99–1.00× on the other three conversions. To reproduce, run `node corpora/utf-as/run.mjs build/corpora/installed-utf-native.wasm build/corpora/installed-utf-x64.wasm` under the shared lock. [Full conversion measurements](results/hub-installed-utf.jsonl).

The experimental packed-arithmetic profile improved SIMD-free ASCII decoding in the installed package on Hub. These rates measure complete calls in MiB/s of input with `AS_SIMD_WORD_ARITHMETIC` toggled. Both builds use the same utf-as source revision `ed2a0b277ac90850c644b6d5f99c4f6c139a0345` and the same x64 JavaScriptCore deployment hint. [V8 samples](results/hub-utf-arithmetic-node-forward.jsonl), [JavaScriptCore samples](results/hub-utf-arithmetic-bun-forward.jsonl).

| Conversion | V8 control | V8 profile | JavaScriptCore control | JavaScriptCore profile |
| --- | ---: | ---: | ---: | ---: |
| ASCII decode | 118.6 | 392.2 | 128.9 | 419.5 |
| ASCII encode | 179.0 | 177.5 | 188.1 | 191.5 |
| Multilingual decode | 16.4 | 18.1 | 17.5 | 19.5 |
| Multilingual encode | 30.3 | 35.6 | 31.9 | 38.4 |

Run `sh corpora/utf-as/build-installed.sh arithmetic` to build both modules and check their lengths and bytes against Node. Time `installed-utf-arithmetic-0.wasm` and `installed-utf-arithmetic-1.wasm` with the utf-as runner under the host timing lock, then reverse the module order in a new process. This comparison measures the bundled SIMD-free changes together with immediate offsets disabled.

The separate `arithmetic-offsets` build isolates immediate offsets in that profile. JavaScriptCore measured 415.7 to 425.1 MiB/s on ASCII decode, with the other three conversions within 0.5%. The V8 capture had a background indexing process during one module order and gave inconsistent ratios. [JavaScriptCore control and candidate](results/hub-utf-offsets-bun-forward.jsonl), [V8 capture](results/hub-utf-offsets-node-forward.jsonl).

### Sparse punctuation sets

For up to sixteen byte values, the x64 compiler searches for four bits that distinguish every member. If a simple bit slice has collisions, it tries XORing two overlapping slices. One SIMD shuffle then returns the expected full byte for each key. Comparing with the original byte rejects nonmembers, including all values that land in an empty slot. Tests cover all 65,536 possible adjacent-byte pairs.

| 64 KiB on Ryzen | vs plain SIMD | vs previous optimizer | vs handwritten hash |
| --- | ---: | ---: | ---: |
| JSON structural punctuation | 1.85× | 1.60× | 0.97× |
| Source-code brackets | 2.47× | 1.61× | 0.97× |
| Operator bytes | 2.62× | 1.04× | 1.17× |

These additional scans count punctuation, including punctuation inside strings. An earlier experiment enabled the rule for three comparisons, reaching 0.96× the previous HTTP delimiter counter on the original cohort. The shipped rule starts at four comparisons and preserves the original cohort's x64 binary. [Plain SIMD](results/hub-sparse-plain.jsonl), [isolated rule](results/hub-sparse-0.jsonl), [handwritten](results/hub-sparse-hand.jsonl), [aggressive schedule](results/hub-shift-rows.jsonl).

Run `sh corpora/sparse-classes/build.sh` after compiling the transform. Use the applications runner with `sparse-1.wasm` second, one of `sparse-plain.wasm`, `sparse-0.wasm`, or `sparse-hand.wasm` first, and the Twitter payload with `65536 134217728`, under the host lock. Set `AS_SIMD_SPARSE_KEYS=0` to disable the rule or `aggressive` for the three-comparison experiment.

#### Rotated bracket and quote predicates

For ordinary SIMD comparisons, the transform looks for a wrapping byte
translation after which membership permits every combination of the
changing bits. JSON's brackets and braces, for example, use offsets
0, 2, 32, and 34 from `[`. One subtraction, AND, and equality replace
their four comparisons. The bracket-or-quote classifier adds one
ordinary equality. The standalone source counts events in Twitter JSON,
including events inside strings.

At 1 MiB on M4 Max, these are input MiB/s and speedups over the previous
transform for the same source.

| Runtime | Brackets and braces | Brackets, braces, and quotes |
| --- | ---: | ---: |
| V8 | 16,406 (1.08×) | 13,557 (1.07×) |
| JavaScriptCore | 15,905 (1.09×) | 13,996 (1.08×) |
| Wago | 25,372 (0.99×) | 22,255 (0.99×) |

The V8 and JavaScriptCore results were 1.24–1.42× plain SIMD and within
1% of the handwritten arithmetic predicates at both sizes. The ARM64
V8 and JavaScriptCore speed profiles select the four- and five-member
shapes by default. Wago stays with the previous profile. Set
`AS_SIMD_ROTATED_BYTE_SETS=0` to isolate the old transform or `1` to
test the larger supported sets. Tests cover every byte for several
translated sets, wrapping offsets, and singleton exceptions. The host
ran on AC with background VM and build activity.
[Raw samples, rates, module hashes and host snapshot](sparse-classes/arm64-structural-mask.tar.gz).

```sh
npm run build:transform
root=build/structural-mask
input=build/twitter.min.json
sh corpora/sparse-classes/structural-mask.sh build arm64-v8 arm64-jsc arm64-wago
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner-build"
atock -t bench -d 'as-simd: structural byte comparisons' -e 3m -- \
  sh corpora/sparse-classes/structural-mask.sh measure arm64 "$input" "$root/runner-build/wago"
node corpora/text-statistics/report.mjs "$root" "$input" "$root/results" structural-mask
```

#### Batching counts after inlining

An inlined Boolean argument can leave a SIMD-valued conditional inside
a mask count when the first loop pass runs. The ARM64 speed profiles
retry eligible functions after local constant propagation. When the
selector disappears, the existing loop pass accumulates the masks in
SIMD lanes and extracts the count once per 128 vectors. The corpus uses
ordinary AssemblyScript with the same shared predicate helper. The
handwritten comparison uses four independent accumulators.

On M4 Max at 1 MiB, each cell shows input MiB/s and ratios against plain
SIMD and the handwritten batch, respectively.

| Runtime | Brackets and braces | Brackets, braces, and quotes |
| --- | ---: | ---: |
| V8 | 54,843 (4.88×, 1.48×) | 36,609 (3.80×, 1.49×) |
| JavaScriptCore | 56,026 (4.42×, 0.99×) | 37,409 (3.30×, 1.00×) |
| Wago | 41,179 (2.02×, 1.27×) | 30,576 (1.80×, 1.32×) |

The improvement over each engine's previous transform was 2.65–3.45×
on the JavaScript engines and 1.39–1.63× on Wago at 1 MiB. The build
checks the scalar oracle at both sides of the 128-vector cutoff,
tests exact memory ends and traps, and compares the default Wasm
against the timed opt-in build. Set `AS_SIMD_LATE_MASK_COUNTS=0` to
isolate the earlier schedule. The host ran on AC with background VM
and build activity.
[Raw samples, summary and host snapshot](sparse-classes/arm64-structural-batch.tar.gz).

```sh
npm run build:transform
root=build/structural-batch
input=build/twitter.min.json
sh corpora/sparse-classes/structural-mask.sh build-batch arm64-v8 arm64-jsc arm64-wago
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner-build"
atock -t bench -d 'as-simd: inlined structural mask batches' -e 3m -- \
  sh corpora/sparse-classes/structural-mask.sh measure-batch arm64 "$input" "$root/runner-build/wago"
node corpora/text-statistics/report.mjs "$root" "$input" "$root/results" structural-mask
```

### Original cohort against handwritten code

The `handwritten` module provides a plain AssemblyScript SIMD reference for all 24 original exports. Its buffer kernels use four ordered transfers per loop and independent stream pointers. The text kernels use manual lookup tables, a signed continuation-byte test, and four-block counting schedules. The module also reuses the handwritten JSON escape and hexadecimal scanners.

On Ryzen at 64 KiB, the automatic x64 transform reached **1.29× plain SIMD** and **1.02× the handwritten reference** across all 24 programs. Individual automatic-to-hand ratios ranged from 0.97× to 1.21×. The same-source plain comparison measured 1.25× at 1 MiB and 1.22× at 16 MiB. The aggregate uses a geometric mean of median per-kernel throughput ratios. [Plain SIMD](results/hub-complement-index-native.jsonl), [handwritten](results/hub-complement-index-handwritten.jsonl), [1 MiB](results/hub-complement-1048576.jsonl), [16 MiB](results/hub-complement-16777216.jsonl).

The initial full comparison found the UTF-8 counter at 0.64× handwritten. For a mask such as `~bits & 0xffff`, the compiler now complements the byte membership set before synthesizing the predicate. A single threshold in signed-byte order needs one comparison. The resulting counter measured 2.23× plain SIMD, 1.53× the previous optimizer, and 0.98× handwritten. [Initial handwritten comparison](results/hub-cohort-auto-vs-hand.jsonl), [isolated rule](results/hub-complement-rows.jsonl).

Run `sh corpora/build.sh` and use `index-native.wasm` or `index-handwritten.wasm` first, `index-x64.wasm` second, and the Twitter payload with `65536 134217728` in the applications runner under the measurement lock. The build emits `index-x64-pre-complement.wasm` with `AS_SIMD_COMPLEMENT_MASKS=0` for historical comparisons.

### Single-input streaming loops

For x64 loops with one vector load and one vector store per iteration, `AS_SIMD_STREAM_FACTOR=8` or `16` increases the number of ordered operations per backedge. At 64 KiB the sixteen-block schedule reached 1.299× plain SIMD and 1.028× hand across all 24 applications. The same-source native comparisons were 1.25× at 1 MiB and 1.24× at 16 MiB. The entire module grew from 7,761 to 10,461 bytes. [64 KiB](results/hub-stream-size-65536.jsonl), [handwritten](results/hub-stream-hand.jsonl), [1 MiB](results/hub-stream-size-1048576.jsonl), [16 MiB](results/hub-stream-size-16777216.jsonl).

Across the seven affected kernels at 128 bytes, the sixteen-block schedule reached 0.947× the four-block default. Adding a four-block cleanup loop with `AS_SIMD_STREAM_TAIL=1` brought that to 1.063×, but at 256 bytes the same cleanup reached 0.953× the default. Both knobs remain opt-in. Use the applications runner with `index-x64.wasm` first and `index-single-8.wasm`, `index-single-16.wasm` or `index-single-tail.wasm` second to isolate these schedules. [128-byte wide](results/hub-stream-small-128.jsonl), [128-byte cleanup](results/hub-stream-tail-128.jsonl), [256-byte wide](results/hub-stream-small-256.jsonl), [256-byte cleanup](results/hub-stream-tail-256.jsonl).

### SWAR for indexed buffers

When a vector load uses an address such as `src + offset` with `usize` locals, the scalar build can keep intermediate values in two 64-bit words. This applies to nested additions and subtractions. Addresses that call functions or read memory retain their original evaluation order.

On Ryzen, the 13 indexed buffer kernels measured **27.68× the previous scalar fallback** and **0.13× plain hardware SIMD** at 64 KiB. Eleven kernels improved by 24× to 119× against the fallback. Complex conjugation and the byte shuffle remained within 1% of their prior throughput. Run `node corpora/shared-offset/build.mjs` after building the transform. The paired captures used `shared-swar-0.wasm` or `shared-native.wasm` first, `shared-swar-1.wasm` second, and `65536 1048576` in the applications runner. [Isolated change](results/hub-indexed-words-swar-0.jsonl), [plain SIMD](results/hub-indexed-words-native.jsonl).

### Bounded byte lookups on x64

With relaxed SIMD enabled in the input feature profile, the transform can select a relaxed byte swizzle when every index is provably in 0–15. Both instructions select the same byte throughout this interval. The compiler recognizes constant byte masks and unsigned byte shifts and retains strict swizzles for unproven inputs.

On Ryzen, upstream utf-as UTF-8 validation reached **1.045× plain SIMD** and **1.048× the optimizer with this rule disabled** on the Twitter corpus. For the original 24 programs, the rule added 0.35% in the geometric mean. URI, hex and Base64 classification improved about 5% each, while several single-table classifiers lost 2–3%. Both the plain and handwritten cohort baselines compiled to identical bytes with or without the extra feature. [Upstream validation](results/hub-validate-bounded-plain.jsonl), [isolated validation](results/hub-validate-bounded-0.jsonl), [isolated cohort](results/hub-bounded-relaxed-0.jsonl), [plain cohort](results/hub-bounded-native.jsonl).

Run `npm run build:transform && sh corpora/bounded-lookup/build.sh` with the pinned utf-as checkout. The build checks the validators against Node on valid and malformed UTF-8 across vector boundaries. Use the applications runner and the Twitter payload with `65536 134217728`. Use `validate-relaxed-plain.wasm` or `validate-relaxed-0.wasm` first and `validate-relaxed-1.wasm` second. The shift-only variant isolates the contribution of constant masks.

### Loading ahead of stores

A handwritten four-block schedule checks that the spans are disjoint and in bounds, computes all four results, then issues the stores. Overlapping or potentially trapping spans take the original ordered loop. On thirteen buffer operations this reached **1.19× plain SIMD**, **1.009× the ordered handwritten schedule** and **1.015× the x64 optimizer** at 64 KiB on Ryzen. The sliding-window maximum lost 5% against the automatic schedule. The modest gain over ordered unrolling leaves this an experiment. [Plain SIMD](results/hub-stream-order-native.jsonl), [ordered hand](results/hub-stream-order-handwritten.jsonl), [automatic](results/hub-stream-order-complement.jsonl).

After the main corpus build, run `node corpora/stream-order/build.mjs`. The applications runner uses the thirteen-export `stream-order.wasm` first and the reference second. The speedups above are the reciprocals of its recorded ratios. The build checks aliasing, unaligned inputs and the contents of memory after a fault. [Automatic grouping and runtime measurements](stream-order).

### JavaScriptCore application runs

Use Bun 1.3.14 in place of Node in the same paired runners. The 24-program comparison used 128 MiB of input per round. The tuned x64 build measured 1.04×–3.30× plain SIMD across individual kernels at 64 KiB. Against the handwritten module, JSON escape counting and hexadecimal counting reached 0.57× and 0.64×. The portable predicate-loop experiment measured 1.57× plain SIMD. [Full handwritten comparison](results/hub-jsc-handwritten.jsonl), [portable scheduling](results/hub-jsc-scheduled-portable.jsonl).

The owned-model runs include allocating, parsing and serializing full objects. Canada parsing and serialization measured 1.01× and 1.08× plain SIMD. CITM measured 1.02× and 1.02×, while Twitter measured 0.95× and 0.97×. The installed utf-as decoder measured 1.23× for ASCII and 1.04× for multilingual UTF-8. Encoding measured 1.01× and 0.99× respectively. The same oracle checks ran under both engines. [Canada](results/hub-jsc-model-canada.jsonl), [CITM](results/hub-jsc-model-citm_catalog.jsonl), [Twitter](results/hub-jsc-model-twitter.jsonl), [utf-as](results/hub-jsc-utf.jsonl).


### Targeting JavaScriptCore on AMD64

The transform can combine Boolean operations on lane masks in vector registers and extract one mask for the scalar consumer. Across all 24 programs this improved JavaScriptCore throughput 1.10× over the x64 default. Escape counting improved 2.34×, Markdown marker counting 1.84×, and HTTP delimiter counting 2.19×. The same change measured 0.99× on V8, so it is selected by the deployment engine setting. Set `AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=jsc` when compiling. The main build emits `index-jsc.wasm`. [JavaScriptCore comparison](results/hub-merge-bun-complement.jsonl), [V8 comparison](results/hub-merge-node-complement.jsonl).

Against plain SIMD, the JavaScriptCore schedule measured 1.97× at 64 KiB, 1.86× at 1 MiB and 1.83× at 16 MiB. At 64 KiB it reached 1.07× handwritten across the cohort. Hex counting remained at 0.64× handwritten. [64 KiB](results/hub-merge-bun-native.jsonl), [1 MiB](results/hub-jsc-tuned-1048576.jsonl), [16 MiB](results/hub-jsc-tuned-16777216.jsonl), [handwritten](results/hub-merge-bun-handwritten.jsonl).

Complete json-as model parsing and serialization ranged from 0.99× to 1.09× plain SIMD. Installed utf-as UTF-8 decoding measured 1.21× on ASCII and 1.04× on multilingual text. Encoding measured 1.00× and 0.99×. [Canada](results/hub-jsc-tuned-canada.jsonl), [Twitter](results/hub-jsc-tuned-twitter.jsonl), [CITM](results/hub-jsc-tuned-citm_catalog.jsonl), [utf-as](results/hub-jsc-tuned-utf.jsonl).

### Independent scalar accumulators

In nine handwritten text classifiers, putting the four population counts into independent scalar accumulators measured 1.010× the original handwritten schedule and 0.984× the automatic x64 schedule on Ryzen/V8 at 64 KiB. UTF-8 codepoint counting dropped 6% and Markdown marker counting improved 7% against hand. The build emits `hand-independent.wasm` with `--use AS_SIMD_SPLIT_COUNTS=1`. Use that module first and the handwritten or automatic full cohort second. The reported speedups are reciprocals of the runner's ratios. [Handwritten](results/hub-independent-handwritten.jsonl), [automatic](results/hub-independent-complement.jsonl).

Three additional fresh-process repetitions on the same Ryzen gave cohort geometric means of **1.944–1.958× on JavaScriptCore** and **1.281–1.284× on V8** at 64 KiB. Both engines ran in the same host reservation, alternating which engine ran first. Both engines used the same plain module. Each ran the tuned module for its deployment profile. Run `node corpora/report.mjs corpora/results/hub-confirm-*.jsonl` to recalculate all six results. [JavaScriptCore repeat](results/hub-confirm-bun-2.jsonl), [V8 repeat](results/hub-confirm-node-2.jsonl).

### Sliding and reversing vector records

The `slideRecords` program snapshots the input, moves half of the array with `copyWithin`, reverses it, and reads records back with negative `at` indices. The scalar transform keeps eligible arrays in inline, pointer-free storage. When a store directly consumes an `at` read, it checks the signed index once and transfers both words without allocating a vector.

At 64 KiB on Ryzen/V8 the scalar build reached **14.91× the boxed fallback and 1.09× same-source hardware SIMD**. Inline layout alone reached 1.07× the boxed fallback. Fusing the relative read and store supplied the larger gain, 13.96× over inline layout alone. Use `sh corpora/packed-records/build.sh` and the applications runner with `methods-swar-1.wasm` second, the Twitter payload and `65536 1048576`. For the fused-versus-native comparison use `65536 33554432`. [Boxed comparison](results/hub-methods-fused-swar-0.jsonl), [plain SIMD](results/hub-methods-fused-native.jsonl), [isolated relative read](results/hub-methods-fused-swar-1.jsonl).

### Inline vector arrays across application modules

The scalar transform follows named imports, including renamed imports, when it can account for the callers of a vector-array parameter or result. In the imported-record fixture one module allocates an array and two functions in another module fill and consume it. The compiler keeps each record in two adjacent 64-bit words. Re-exported and indirectly referenced functions keep their existing public representation.

On the Ryzen the cross-module reversal reached **21.38× the previous scalar implementation**, **1.34× same-source plain SIMD**, and **0.79× handwritten SWAR**. The build emits `linked-records-0.wasm` and `linked-records-1.wasm` using `AS_SIMD_LINKED_BUFFERS=0` and `1`. Run `sh corpora/packed-records/build.sh`, then the applications runner at 64 KiB with `linked-records-1.wasm` second. Use 1 MiB per round against the original scalar build and 32 MiB per round against `imported-records-native.wasm` or `records-hand.wasm`. [Isolated change](results/hub-linked-linked-records-0.jsonl), [plain SIMD](results/hub-linked-imported-records-native.jsonl), [handwritten](results/hub-linked-records-hand.jsonl).

### Counting signed lanes in scalar builds

Four programs count tagged bytes, negative PCM samples, and negative 32- and 64-bit words. The source calls `popcnt(v128.bitmask<T>(v128.load(p)))`. The transform loads two words, selects the sign bit from every lane and shifts the second set of signs into free positions in the first word. One population count then covers both halves.

On Ryzen/V8 at 64 KiB the four programs reached **61.38–66.55× the prior boxed scalar implementation** and **0.998–1.006× handwritten SWAR**. Most of the gain comes from eliminating boxing and mask extraction. Handwritten code using separate population counts performed within 1% of the fused count. Against hardware SIMD the automatic scalar builds reached 0.94× for bytes, 1.00× for 16-bit samples and 0.71× for both wider types. The native SIMD schedule stays enabled on SIMD targets. [Prior scalar](results/hub-sign-auto-swar-0.jsonl), [handwritten](results/hub-sign-auto-hand.jsonl), [hardware SIMD](results/hub-sign-auto-native.jsonl), [separate counts](results/hub-sign-hand-separate.jsonl).

Build with `npm run build:transform && sh corpora/sign-counts/build.sh`. Run the applications runner with `signs-swar-1.wasm` second, the Twitter payload and `65536 134217728`. Use `signs-swar-0.wasm`, `signs-hand.wasm` or `signs-native.wasm` first to select the baseline.

### Short copies inside complete json-as models

One parse of the Twitter model issued 5,946 variable-length copies. The most common lengths were 12 bytes (1,057 calls), 4 bytes (530), and 16 bytes (399). The parser for CITM issued 1,037 copies and Canada issued 1,145. Each serializer issued only three or four. To count a workload, run `node corpora/short-copy/count.mjs MODEL.wasm PAYLOAD.json`. The counter runs separately from the timed comparison.

Two handwritten implementations replace dynamic copies throughout the already compiled x64 model. One dispatches on common exact lengths. The other copies the two ends of short spans with scalar or vector loads. Both snapshot before writing and preserve overlapping copies and the no-partial-write guarantee on a trap. Build the models first, then run `node corpora/short-copy/build.mjs && node corpora/short-copy/check.mjs`.

On Ryzen/V8 the short-copy replacements measured **0.98–1.01×** the control for full parsing. The default transform keeps the engine's bulk copy. For an identical comparison, use the models runner with `short-copy/NAME-control.wasm` first, the fixed or ranges module second, the minified payload, and `--schema=build/corpora/models/NAME.schema.json`. [Twitter ranges](results/hub-short-copy-twitter-ranges.jsonl), [Twitter fixed](results/hub-short-copy-twitter-fixed.jsonl), [CITM](results/hub-short-copy-citm_catalog-ranges.jsonl), [Canada](results/hub-short-copy-canada-ranges.jsonl).

### Reusing predicate masks to find the first lane

The string-event and line-break programs check whether a block contains a matching byte, then count trailing zeros in its lane mask. The x64 optimizer reuses one bitmask for both operations when the input consists of complete comparison lanes. If the source returns 16 for an empty byte mask, the optimizer can set bit 16 before counting zeros. This also exposes the loop to the existing unroller.

| Ryzen, 64 KiB | String events | Line breaks |
| --- | ---: | ---: |
| V8 vs plain SIMD | 1.10× | 1.35× |
| JavaScriptCore vs plain SIMD | 1.58× | 1.44× |
| V8 vs handwritten four-way sentinel | 1.00× | 0.99× |
| JavaScriptCore vs handwritten four-way sentinel | 1.02× | 0.97× |

The simpler handwritten version that shares a mask and uses a conditional measured within 1% of the transform with the sentinel disabled. The comparison against the handwritten four-way sentinel includes its four independent accumulators. [V8 vs plain](results/hub-branch-sentinel-node-plain.jsonl), [JavaScriptCore vs plain](results/hub-branch-sentinel-bun-plain.jsonl), [V8 vs hand](results/hub-branch-sentinel-node-best.jsonl), [JavaScriptCore vs hand](results/hub-branch-sentinel-bun-best.jsonl).

In complete json-as models, the shared mask changed V8 parsing by 1.02× on Twitter, 1.01× on Canada and 1.00× on CITM. The three JavaScriptCore parsing ratios ranged from 1.00× to 1.01×. Both engines used the same pair of x64 modules for this isolated comparison. [Twitter V8](results/hub-model-share-node-twitter.jsonl), [Canada V8](results/hub-model-share-node-canada.jsonl), [CITM V8](results/hub-model-share-node-citm_catalog.jsonl), [Twitter JavaScriptCore](results/hub-model-share-bun-twitter.jsonl).

Run `sh corpora/branch-masks/build.sh` after building the transform. Use `branch-masks/auto-1.wasm` second in the applications runner with the 64 KiB Twitter input and 128 MiB per round. The models builder labels the previous x64 schedule `x64` and the x64 schedule with mask reuse `shared-mask` to reproduce historical samples. Run the models runner with the corresponding x64 module first and `--schema=build/corpora/models/NAME.schema.json`.

### Tagged byte lookups

For builds that enable relaxed SIMD, the x64 transform recognizes indices in 0–15 or 128–255. The high-bit range selects zero under both strict and relaxed semantics. This permits one byte shuffle for tagged palette indices and signed quantization buckets. Indices with a possible value in 16–127 retain strict semantics. [WebAssembly numerical instructions](https://webassembly.github.io/spec/core/exec/numerics.html#op-ivrelaxed-swizzle-lane).

On Ryzen/V8 the tagged palette and positive-level lookup measured **1.09× and 1.43×** same-source plain SIMD. Against the previous transform they measured **1.05× and 1.41×**. Against handwritten relaxed swizzles they measured 0.98× each. Bun 1.3.14 rejected the relaxed opcode on Hub. Build with `sh corpora/tagged-lookup/build.sh`, then run the applications runner with `tagged-lookup/auto-1.wasm` second and `65536 134217728`. [Plain SIMD](results/hub-tagged-plain.jsonl), [isolated change](results/hub-tagged-auto-0.jsonl), [handwritten](results/hub-tagged-hand.jsonl).

### Splitting independent blocks across SIMD and GP registers

The five handwritten schedules in `alu-mix` process identical data in four-block groups. Each schedule assigns zero, one, two, three or four blocks to scalar 64-bit operations and the rest to paired SIMD lanes. All use the same rounds, pointer progression and output. The GP implementation processes two independent 64-bit words per block. These hash and PRNG experiments measure GP/SIMD scheduling. Each GP word holds one logical 64-bit lane.

At 64 KiB on the Ryzen 7 7800X3D, these 50:50 splits beat **both** pure schedules in three fresh processes per baseline. Values are ranges of per-process median throughput ratios.

| Workload | Engine | vs 100% SIMD | vs 100% GP |
| --- | --- | ---: | ---: |
| Four SplitMix64 finalizers | V8 | 1.857–1.860× | 1.164–1.170× |
| Four xorshift64 advances | JavaScriptCore | 1.355–1.357× | 1.219–1.223× |

The same split on one xorshift advance measured 0.643–0.649× pure SIMD on V8. On JavaScriptCore the four-finalizer split reached about 1.50× pure SIMD and 0.71× pure GP. The most efficient mix depends on the operations and JIT. The host blocked unprivileged performance counters, so the samples establish throughput and do not identify same-cycle issue. [V8 vs SIMD](results/hub-alu-confirm-node-0-2.jsonl), [V8 vs GP](results/hub-alu-confirm-node-4-2.jsonl), [JavaScriptCore vs SIMD](results/hub-alu-confirm-bun-0-2.jsonl), [JavaScriptCore vs GP](results/hub-alu-confirm-bun-4-2.jsonl).

Build with `sh corpora/alu-mix/build.sh`. Pass the applications runner `alu-mix/gp-0.wasm` or `alu-mix/gp-4.wasm` first, `alu-mix/gp-2.wasm` second, the Twitter payload, and `65536 134217728`.

The packed variant uses **sixteen independent four-bit elements inside each 64-bit GP register** for multiplication by two in GF(16). It also tests population counting within eight byte lanes. On Ryzen/V8, four consecutive field doublings with half the blocks processed by SWAR reached **1.347–1.351× pure SIMD and 1.387–1.389× pure SWAR** in three fresh paired runs against each endpoint. A single doubling reached 0.945–0.956× pure SIMD, and byte population counting reached 0.599–0.608×. On JavaScriptCore, four field doublings peaked at 1.06× pure SIMD with one GP block per group of four. Use the same build and runner with `packed-0.wasm`, `packed-2.wasm` and `packed-4.wasm` in place of the 64-bit-lane modules. [Four-bit lanes vs SIMD](results/hub-packed-confirm-0-2.jsonl), [vs SWAR](results/hub-packed-confirm-4-2.jsonl), [JavaScriptCore](results/hub-packed-alu-bun-0-1.jsonl).

### Automatic GP/SIMD scheduling

The plain inputs in `alu-mix/automatic.ts` and `alu-mix/automatic-packed.ts` use SIMD throughout. For an eligible x64 loop the transform splits the 128-bit expression into two 64-bit words on selected iterations. It recognizes lane-local arithmetic, shifts, Boolean operations, constants and intermediate locals. It limits the rewrite to a single source load and destination store in private memory. Both words are computed before storing, including when the source overlaps the destination.

The rates are per-module medians in MiB/s of input. The speedups are the
medians of the paired round ratios.

| Ryzen 64 KiB, plain SIMD → automatic | V8 | JavaScriptCore |
| --- | ---: | ---: |
| One 64-bit hash finalizer | 8,589 → 11,324 (1.32×) | 6,225 → 8,871 (1.43×) |
| Four hash finalizers | 1,527 → 2,804 (1.84×) | 1,149 → 2,377 (2.07×) |
| Four xorshift64 advances | 8,960 → 10,659 (1.19×) | 4,328 → 5,931 (1.37×) |
| Four packed GF(16) doublings | 4,377 → 6,021 (1.38×) | 6,887 → 7,465 (1.09×) |

The handwritten half-GP schedule also beat both endpoints in separate
paired runs. On V8, four GF(16) doublings reached 5,889 MiB/s against
4,365 for pure SIMD and 5,906 against 4,252 for pure SWAR. On
JavaScriptCore, four xorshift64 advances reached 5,915 MiB/s against
4,365 for pure SIMD and 5,921 against 4,856 for pure GP.
[V8 SIMD pair](results/hub-packed-confirm-0-2.jsonl),
[V8 SWAR pair](results/hub-packed-confirm-4-2.jsonl),
[JavaScriptCore SIMD pair](results/hub-alu-confirm-bun-0-2.jsonl),
[JavaScriptCore GP pair](results/hub-alu-confirm-bun-4-2.jsonl).

The automatic four-round field loop reached 1.02× the handwritten half-GP schedule on V8. For four hash finalizers on JavaScriptCore, it selected GP arithmetic throughout the main unrolled loop and measured 0.99× the pure-GP handwritten version. Single field doublings and byte population counts retained SIMD. The ordinary unroller can also affect the comparison to plain SIMD. Set `AS_SIMD_MIXED_LANES=0` to isolate the GP scheduling change. [V8 plain](results/hub-auto-plain-node-auto.jsonl), [JavaScriptCore plain](results/hub-auto-plain-bun-auto.jsonl), [packed plain](results/hub-auto-plain-node-auto-packed.jsonl), [handwritten packed](results/hub-auto-mix-node-packed-2.jsonl), [handwritten GP](results/hub-auto-mix-bun-gp-4.jsonl), [V8 schedule alone](results/hub-auto-mix-node-auto-packed-0.jsonl).

Build the transform and run `sh corpora/alu-mix/build.sh`. In the paired applications runner use `auto-plain.wasm` or `auto-packed-plain.wasm` first and the corresponding `-1.wasm` (V8) or `-jsc.wasm` second. All modules are under `build/corpora/alu-mix/`. The build also checks unaligned and overlapping buffers, loop tails and memory contents after either operand traps.

On the battery-powered M4 Max, the automatic ARM64 profile reached **1.13× handwritten** across the same 24 programs at 64 KiB (geometric mean of per-program paired medians, Node 26.4.0). This measures the full profile. The x64 mixed GP/SIMD rule is disabled on ARM64. [M4 Max handwritten comparison](results/arm64-cohort-handwritten.jsonl).

### SIMD-free vector helpers

The experimental `AS_SIMD_WORD_HELPERS=1` rule works with the
`AS_SIMD_WORD_ARITHMETIC=1` profile and ordinary AssemblyScript vector source. It
keeps vector arguments, local definitions and returned values in two integer
words through eligible private, straight-line calls. Argument expressions are
evaluated once in source order. Calls with effects, alternate name bindings
or unsupported operations keep their original lowering. Existing specialized
rotations retain their lowering.

At 64 KiB, four SplitMix64 finalizers dropped from **53,248 managed allocations
to zero** per call. Four packed GF(16) doublings dropped from **86,016 to
zero**. The allocation count comes from an instrumented `__new` that excludes
the benchmark buffers. The standalone build also checks block tails, unaligned
inputs and overlapping regions. The BLAKE3 and installed utf-as fallback
comparison modules remained byte-identical with the rule toggled.

| Four SplitMix64 finalizers, 64 KiB, MiB/s | Plain SIMD | SWAR before helper lowering | SWAR with helper lowering | Handwritten GP |
|---|---:|---:|---:|---:|
| Ryzen V8 | 1,527 | 34 | 2,420 | 2,429 |
| Ryzen JavaScriptCore | 1,147 | 37 | 2,490 | 2,408 |
| Ryzen Wago | 1,645 | 28 | 2,395 | 2,231 |
| M4 Max V8 | 2,021 | 39 | 4,514 | 4,591 |
| M4 Max JavaScriptCore | 1,967 | 50 | 4,734 | 4,804 |

Absolute rates are geometric means from opposite process orders, with the
optimized column taken from the paired plain-SIMD comparison. For the four
field doublings, helper lowering reached **4,173 and 4,372 MiB/s** on Ryzen V8
and JavaScriptCore against **21 and 23 MiB/s** with the rule disabled. Wago
reached **3,640 MiB/s** against **17 MiB/s** with the rule disabled. Plain
SIMD still led by 3% on V8, 53% on JavaScriptCore and 102% on Wago for that
fixture. The M4 ran on battery with concurrent desktop and correctness-test
activity.
[Ryzen V8 comparison](results/hub-word-helpers-plain-node-forward.jsonl),
[Ryzen JavaScriptCore comparison](results/hub-word-helpers-plain-bun-forward.jsonl),
[Ryzen Wago comparison](results/hub-word-helpers-wago-forward.jsonl),
[M4 V8 comparison](results/arm64-word-helpers-plain-node-forward.jsonl),
[M4 JavaScriptCore comparison](results/arm64-word-helpers-plain-bun-forward.jsonl).

```sh
npm run build:transform
sh corpora/alu-mix/build-word-helpers.sh x64
node corpora/alu-mix/count-word-helpers.mjs
modules=build/corpora/word-helpers
payload=../json-as/assembly/__benches__/payloads/twitter.min.json
out=build/word-helpers/results
atock -t bench -d 'as-simd: vector helpers' -e 10m -- \
  sh corpora/alu-mix/measure-word-helpers.sh "$modules" "$payload" hub "$out"
node corpora/alu-mix/report-word-helpers.mjs "$modules" "$payload" "$out"
```

The M4 replay used the same binaries and `arm64 "$out" 4194304` as the last
three arguments to the measurement script. For Wago, build the existing
[stream-order runner](stream-order#reproduce). Pass either
`"$modules/word-helpers"` or `"$modules/word-helpers-packed"` as the module
directory and use its last path component as the suite argument. Capture both
orders under the host lock in `hub-word-helpers[-packed]-wago-{forward,reverse}.jsonl`.

### Recovering two erased shards

The erasure decoder takes the residual P and Q parity shards of a GF(16) code and recovers both missing source shards. Each byte carries two independent field elements. The build checks the output against an independent nibble-by-nibble encoder, including all 256 possible pairs of field elements. It also compares overlapping buffers, tails and partial progress on traps. Run `sh corpora/erasure/build.sh`. The application runner takes `65536 134217728 2` after the payload path to time recovery of both 64 KiB outputs.

On Ryzen/V8 the two-input mixed schedule reached **1.19× same-source plain SIMD** and **1.16× the same optimizer with GP scheduling disabled**. On JavaScriptCore the experimental split fell to **0.80×** for both comparisons. The JSC profile keeps the SIMD path for two-input expressions. Rebuild the rejected variant with `AS_SIMD_MIXED_TWO_LOADS=1` and `AS_SIMD_ENGINE=jsc`. [V8 plain](results/hub-recovery-node-plain.jsonl), [V8 isolated](results/hub-recovery-node-0.jsonl), [JSC plain](results/hub-recovery-bun-plain.jsonl), [JSC isolated](results/hub-recovery-bun-0.jsonl).

On the battery-powered M4 Max, enabling predicate-loop scheduling across all 24 programs measured 1.002× the portable profile and 1.008× the ARM64 profile. Both profiles retain their current defaults. [Portable](results/arm64-scheduler-portable.jsonl), [ARM64](results/arm64-scheduler-arm64.jsonl).

### Synthesizing lookup tables from arithmetic

For a long chain of packed shifts and Boolean operations, the x64 transform tracks exactly which input bits determine each output bit. When every output nibble depends only on its corresponding input nibble and the mapping repeats across all bytes, the transform emits two 16-entry SIMD lookups. The generated tables can differ for high and low nibbles. This works with ordinary AssemblyScript intrinsics. The decoder supplies the multiplication as shifts, masks and XORs.

| Two-shard recovery on Ryzen | V8 | JavaScriptCore |
|---|---:|---:|
| Handwritten lookup / plain SIMD arithmetic | 1.48× | 1.50× |
| Automatic / plain SIMD arithmetic | 1.54× | 2.02× |
| Automatic / handwritten lookup | 1.05× | 1.30× |

V8 favored rewriting the original store, including its cleanup iterations. JavaScriptCore favored applying the lookup to the four-way unrolled loop. The two placements are directly compared in the recorded runs. Rebuild with `sh corpora/erasure/build.sh`. The `all.wasm` and `table.wasm` files contain the V8 and JSC profiles respectively. Set `AS_SIMD_NIBBLE_TABLES=0` to reproduce the earlier mixed-register schedules. [V8 plain](results/hub-nibble-stores-node-plain.jsonl), [V8 handwritten](results/hub-nibble-stores-node-hand.jsonl), [JSC plain](results/hub-nibble-auto-bun-plain.jsonl), [JSC handwritten](results/hub-nibble-auto-bun-hand.jsonl), [V8 placement](results/hub-nibble-stores-node-table.jsonl), [JSC placement](results/hub-nibble-stores-bun-table.jsonl).

The same synthesis handles affine maps over a full byte, where both input nibbles can contribute to any output bit. It combines the two table lookups with XOR when their output bits overlap. For two-shard recovery over GF(256), the corpus uses the polynomial 0x11d and parity equations P = A ⊕ B and Q = A ⊕ 92B. Its independent encoder verifies recovery of all 65,536 possible source-byte pairs. On Ryzen, the automatic decoder measured **1.91× plain SIMD and 1.04× handwritten lookup on V8**, and **4.01× plain SIMD and 1.29× handwritten lookup on JavaScriptCore**. Use the modules under `build/corpora/erasure-bytes/` with the same two-output runner. [V8 plain](results/hub-byte-recovery-node-plain.jsonl), [V8 handwritten](results/hub-byte-recovery-node-hand.jsonl), [JSC plain](results/hub-byte-recovery-bun-plain.jsonl), [JSC handwritten](results/hub-byte-recovery-bun-hand.jsonl).

The same analysis can emit an integer-only affine map for the packed-word
decoder and for the GP portion of a mixed SIMD loop. [Throughput, source,
and reproduction](erasure).

A second GF(256) source expresses each field doubling with native byte-lane addition, a signed byte shift, a mask and an XOR. Against this shorter plain SIMD baseline, automatic synthesis reached **1.87× on V8 and 2.59× on JavaScriptCore**. Against the handwritten lookup it reached **1.01× and 1.29×**. The optimizer recognizes equal-input byte addition as a shift and checks lane boundaries and sign extension. Use the `erasure-lanes` build for this comparison. [V8 plain](results/hub-recovery-lanes-node-plain.jsonl), [JSC plain](results/hub-recovery-lanes-bun-plain.jsonl), [V8 handwritten](results/hub-recovery-lanes-node-hand.jsonl), [JSC handwritten](results/hub-recovery-lanes-bun-hand.jsonl).

The pure SWAR version uses eight field elements per `u64` and contains no SIMD intrinsics. With SIMD enabled, the same analysis can convert its shifts and masks into vector lookups, preserving the eight-byte memory access. This reached **1.17× the original SWAR on V8 and 2.18× on JavaScriptCore**. Eight-byte iterations still left throughput on the table. Against the sixteen-byte handwritten lookup, the generated SWAR version measured 0.45× and 0.52×. The build also checks the original SWAR source with SIMD disabled. [V8 SWAR](results/hub-swar-lookup-node-swar.jsonl), [JSC SWAR](results/hub-swar-lookup-bun-swar.jsonl), [V8 handwritten SIMD](results/hub-swar-lookup-node-bytes.jsonl), [JSC handwritten SIMD](results/hub-swar-lookup-bun-bytes.jsonl).

### Testing a three-way SIMD, SWAR and scalar float schedule

The audio kernels rectify packed f32 samples and copy polarity from a second signal. Each 48-byte group uses three 16-byte blocks. Schedule digits select a SIMD block (0), two packed GP words (1), or four scalar floating-point operations (2). All schedules produce identical bits, including signed zero, subnormals, infinities and NaN payloads. Build with `sh corpora/float-mix/build.sh` and run the applications runner with `0.wasm` first, then the selected schedule.

| Ryzen throughput vs all SIMD | V8 rectify | V8 copy polarity | JSC rectify | JSC copy polarity |
|---|---:|---:|---:|---:|
| Two SIMD blocks, one GP | 0.96× | 0.91× | 0.94× | 0.81× |
| Two SIMD blocks, one scalar float | 0.58× | 0.54× | 0.77× | 0.56× |
| One block each of SIMD, GP and scalar float | 0.52× | 0.49× | 0.73× | 0.48× |

All-SIMD was fastest in both engines. Splitting the blocks traded one full-width operation for multiple narrower operations. These throughput measurements compare the lowering strategies and do not resolve the physical execution ports used by the JIT. [V8 three-way](results/hub-float-node-12.jsonl), [JSC three-way](results/hub-float-bun-12.jsonl), [V8 GP](results/hub-float-node-1.jsonl), [JSC GP](results/hub-float-bun-1.jsonl), [V8 scalar float](results/hub-float-node-2.jsonl), [JSC scalar float](results/hub-float-bun-2.jsonl).

Increasing each GF(256) shard from 64 KiB to 1 MiB and 16 MiB preserved the advantage over native byte-lane arithmetic. V8 measured **1.86× and 1.81×** plain SIMD and **1.02×** handwritten at both sizes. JavaScriptCore measured **2.61× and 2.49×** plain SIMD and **1.23× and 1.25×** handwritten. The paired runner validated both full output spans before timing. Pass `1048576 134217728 2` or `16777216 134217728 2` after the payload path. [V8 1 MiB](results/hub-recovery-size-node-1048576-plain.jsonl), [V8 16 MiB](results/hub-recovery-size-node-16777216-plain.jsonl), [JSC 1 MiB](results/hub-recovery-size-bun-1048576-plain.jsonl), [JSC 16 MiB](results/hub-recovery-size-bun-16777216-plain.jsonl).

The portable profile enables vector lookup synthesis with just `--transform as-simd --enable simd -O3`. For the two-shard GF(16) decoder it measured **1.59× plain SIMD and 0.995× handwritten** on the M4 Max, and **1.47× plain SIMD and 1.00× handwritten** on Ryzen/V8. Ryzen/JavaScriptCore measured **1.49× plain SIMD and 1.01× handwritten** with the same portable Wasm. The Apple run reported AC power under the host's power-saving policy. The build checks that the default module is byte-identical to the measured portable module. [M4 Max plain](results/arm64-nibble-plain.jsonl), [M4 Max handwritten](results/arm64-nibble-hand.jsonl), [Ryzen V8 plain](results/hub-portable-nibble-node-plain.jsonl), [Ryzen JSC plain](results/hub-portable-nibble-bun-plain.jsonl).

### Late optimization across all 24 kernels

A further Binaryen level-3 optimization pass over the emitted x64 module measured 0.999× the existing V8 schedule. Flattening the expressions, eliminating local common subexpressions, simplifying locals and optimizing again measured 1.002×. On JavaScriptCore the corresponding cohort means were 1.008× and 1.000×. The default compiler pipeline keeps its existing pass count. Run `node corpora/pipeline/build.mjs` after building the application kernels to reproduce both alternatives. [V8 repeat](results/hub-pipeline-node-repeat.jsonl), [V8 flatten](results/hub-pipeline-node-flatten.jsonl), [JSC repeat](results/hub-pipeline-bun-repeat.jsonl), [JSC flatten](results/hub-pipeline-bun-flatten.jsonl).

### What V8 emitted on Ryzen

A TurboFan disassembly confirms that the mixed four-doubling function contains both scalar integer and vector arithmetic. Across the complete native function, including its cleanup and repeated loop bodies, there were 16 `shrq`, 16 `xorq`, and 20 `vpsrlq` instruction sites. The pure-SIMD single-doubling function had eight `vpsrlq` sites and no `shrq`. The newer GF(256) lookup decoder emitted `vpshufb`. In the three-way rectifier the engine emitted `vandps` and `vmovss` alongside GP bit operations. Static code establishes which instructions the JIT generated. Same-cycle issue and execution-port utilization require additional hardware measurements. Under the timing lock on x64 Node, run `node corpora/alu-mix/native-instructions.mjs build/corpora/alu-mix/auto-packed-1.wasm build/corpora/float-mix/12.wasm build/corpora/erasure-lanes/v8.wasm`. [Instruction counts, module hashes, engine and flags](results/hub-v8-native-instructions.json).

### Keeping vector constants in registers

The first experiment moved frequently repeated vector literals from the loop into arguments of an internal function. At 64 KiB, passing up to two constants per function measured 1.31× the existing x64 V8 optimizer across the 24 programs. Passing up to six measured 1.33×. On JavaScriptCore the corresponding ratios were 1.02× and 1.01×. The prototype rewrites the emitted application module. Rebuild it with `node corpora/loop-constants/build.mjs`. Separately, V8's experimental 256-bit revectorization flag measured 1.29× plain SIMD and 1.02× handwritten for the earlier x64 optimizer with that flag applied to both sides. [Two constants](results/hub-constants-node-2.jsonl), [six constants](results/hub-constants-node-6.jsonl), [JSC](results/hub-constants-bun-6.jsonl), [revectorization](results/hub-revec-native.jsonl).

The drop-in transform keeps up to six repeated vector constants in locals across eligible leaf loops. It materializes each literal before entering the loop with a vector-valued zero derived from the high bits of the memory32 page count. At the maximum 65,536 pages those bits are still zero. Memory64, multi-memory and custom-page-size modules skip this rule. The common profile also groups equivalent lane masks and unrolls loops containing the synthesized byte predicates. [WebAssembly memory growth limit](https://webassembly.github.io/spec/versions/core/WebAssembly-2.0.pdf#page=121).

| 24 programs, 64 KiB | Default vs plain SIMD | Default vs handwritten | x64 profile vs plain SIMD | x64 profile vs handwritten |
|---|---:|---:|---:|---:|
| Ryzen V8 | 1.76× | 1.42× | 1.88× | 1.49× |
| Ryzen JavaScriptCore | 1.74× | 0.99× | 1.97× | 1.07× |
| M4 Max V8 | 1.72× | 1.23× | 1.53× | 1.15× |

The M4 x64 column uses the same measured x64 cohort binary as Ryzen. The smaller portable stream schedule was faster on the M4. On Ryzen/V8, the current x64 profile reached 1.77× plain SIMD at 1 MiB and 1.76× at 16 MiB. Against explicit handwritten hoisting in CSV scanning and floating-point gain, the automatic x64 implementation averaged 1.01× on V8 and 1.07× on JavaScriptCore. Results are geometric means of paired per-program medians. [Default V8](results/hub-common-node-native.jsonl), [default JSC](results/hub-common-bun-native.jsonl), [default M4](results/arm64-common-native.jsonl), [x64 V8](results/hub-invariants-node-jsc-native.jsonl), [x64 JSC](results/hub-invariants-bun-jsc-native.jsonl), [1 MiB](results/hub-common-x64-1048576.jsonl), [16 MiB](results/hub-common-x64-16777216.jsonl), [hand-hoisted V8](results/hub-hand-hoist-node.jsonl).

Compiling each of the 24 applications into its own Wasm file also gave 1.75× plain SIMD with the default profile and 1.84× with the x64 profile on Ryzen/V8. JavaScriptCore measured 1.71× and 1.90× respectively. Run `node corpora/loop-constants/individual.mjs build` after `sh corpora/build.sh`, then run `node corpora/loop-constants/individual.mjs run native default PATH_TO_TWITTER_JSON` under the host lock. Substitute `hand` for the baseline and `x64` for the profile to reproduce those comparisons. [V8 standalone](results/hub-individual-node-native-default.jsonl), [JSC standalone](results/hub-individual-bun-native-default.jsonl), [V8 vs hand](results/hub-individual-node-hand-x64.jsonl), [JSC vs hand](results/hub-individual-bun-hand-x64.jsonl).

The full owned json-as models still spend much of their time outside these loops. Across Canada, CITM and Twitter on both Ryzen engines, default-profile parse and serialization ratios ranged from 0.97× to 1.08× plain SIMD. Installed utf-as conversions measured 1.00–1.27× on V8 and 0.98–1.24× on JavaScriptCore. The whole-model oracle checks all fields and exact serialized output. [V8 Twitter](results/hub-model-node-current-twitter.jsonl), [JSC Twitter](results/hub-model-bun-current-twitter.jsonl), [JSC Canada](results/hub-model-bun-current-canada.jsonl), [V8 utf-as](results/hub-utf-node-current.jsonl), [JSC utf-as](results/hub-utf-bun-current.jsonl).

### Folding repeated ranges before testing byte membership

For a byte set written as four or more comparisons, the compiler can partition the accepted bytes into pairs under a single-bit flip and a disjoint residual set. If both sets reduce to single masked ranges, it emits their two range tests. On hexadecimal text this automatically produces the case fold and the separate digit check that were present in the handwritten scanner. Across the paired profiles, the hex counter improved 1.41–1.49× over the preceding automatic classifier on Ryzen.

| Final 24-program cohort, 64 KiB | Default vs plain | Default vs handwritten | x64 vs plain | x64 vs handwritten |
|---|---:|---:|---:|---:|
| Ryzen V8 | 1.79× | 1.44× | 1.91× | 1.49× |
| Ryzen JavaScriptCore | 1.79× | 1.00× | 2.00× | 1.09× |

At 1 MiB and 16 MiB the final x64 profile measured 1.81× and 1.78× plain SIMD on V8. The default binary is `index-drop-in.wasm`, produced with no architecture or optimizer environment settings. Set `AS_SIMD_FOLDED_RANGES=0` to isolate the range synthesis. [V8 default](results/hub-release-node-portable-native.jsonl), [JSC default](results/hub-release-bun-portable-native.jsonl), [V8 x64](results/hub-release-node-x64-native.jsonl), [JSC x64](results/hub-release-bun-x64-native.jsonl), [V8 x64 vs handwritten](results/hub-release-node-x64-handwritten.jsonl), [1 MiB](results/hub-release-x64-1048576.jsonl), [16 MiB](results/hub-release-x64-16777216.jsonl).

In the final standalone build, with one entry point per Wasm file, portable V8 measured **1.78× plain SIMD and 1.42× handwritten**. Portable JavaScriptCore measured **1.75× and 1.00×**. The x64 profiles reached **1.86× and 1.50×** on V8 and **1.94× and 1.10×** on JavaScriptCore. The default-profile geometric means include the regressions. At 64 KiB, 15 of 24 standalone V8 programs and 13 of 24 JavaScriptCore programs reached 1.5× against same-source plain SIMD in the final build. [Final standalone V8](results/hub-standalone-node-native-default.jsonl), [final standalone JSC](results/hub-standalone-bun-native-default.jsonl), [x64 V8 handwritten](results/hub-standalone-node-hand-x64.jsonl), [x64 JSC handwritten](results/hub-standalone-bun-hand-x64.jsonl).

The no-hint M4 Max run measured 1.65× plain SIMD and 1.20× handwritten. Folding the two ranges slowed its hex scan to 0.87× the preceding threshold-table implementation. The explicit ARM64 profile therefore retains the threshold-table lowering, and `AS_SIMD_FOLDED_RANGES=1` enables the alternative for experiments. [M4 plain](results/arm64-folded-native.jsonl), [M4 handwritten](results/arm64-folded-handwritten.jsonl), [isolated ARM change](results/arm64-folded-current-default.jsonl).

TurboFan on Ryzen emitted 24 GP-to-vector `vmovq` sites in the CSV scanner's main loop before hoisting and zero after hoisting. The two static loop listings contain different unrolled bodies. The counts establish that the JIT removed a recurring transfer, while the timing comparisons measure the net throughput change. Reproduce the disassembly under the host lock with `node corpora/loop-constants/native.mjs build/corpora/index-x64.wasm build/corpora/index-current-x64.wasm`. [Machine-code counts and module hashes](results/hub-loop-registers.json).

### Specializing optional arguments in the Twitter model

The experimental transform in `corpora/call-arity/` specialized 191 direct calls across 28 function and argument-count combinations. It resolves the first read of AssemblyScript's argument-count global on entry to a cloned function. The original function handles other calls. Both versions passed the upstream model round-trip check and serialized identically. Relative to the existing x64 optimizer, Ryzen/V8 measured 1.014× for parsing and 1.010× for serialization. JavaScriptCore measured 0.967× and 1.006× respectively. The ordinary transform omits this pass. To reproduce, build the pinned Twitter model as above, run `sh corpora/call-arity/build.sh`, and compare `twitter-current-x64.wasm` with `twitter-arity.wasm` using the model runner and its explicit schema option. [V8 samples](results/hub-model-arity-node.jsonl), [JavaScriptCore samples](results/hub-model-arity-bun.jsonl).

### Modeling the Ryzen instruction schedule

We captured the V8 TurboFan main loops for the all-SIMD, half-GP and all-GP packed programs on Hub. LLVM 22.1.8 simulated the instruction bytes with its Zen 4 model, 100 loop iterations and disjoint loads and stores. The rows below normalize for the number of bytes the compiled loop processes. TurboFan unrolled the SIMD population-count loop to 256 bytes per backedge. The Hub throughput run used the same Wasm binaries with TurboFan forced from startup, 64 KiB buffers and nine paired rounds. [Captured bytes and model results](results/hub-zen4-loop-model.json), [Ryzen timing vs SIMD](results/hub-mca-0.jsonl), [Ryzen timing vs SWAR](results/hub-mca-4.jsonl).

| Operation | Modeled cycles per 64 B, SIMD / mixed / SWAR | Modeled mixed throughput vs SIMD | Measured mixed throughput vs SIMD |
|---|---:|---:|---:|
| Four field doublings | 41.71 / 46.67 / 62.20 | 0.89× | 1.36× |
| One field doubling | 12.16 / 15.62 / 18.54 | 0.78× | 0.98× |
| Per-byte population count | 9.05 / 16.83 / 24.23 | 0.54× | 0.62× |

In four modeled iterations of the mixed four-doubling loop, 141 simulated cycles issued both a GP arithmetic instruction and a vector arithmetic instruction. The model still picked pure SIMD as fastest for that loop. On the physical CPU, the mixed version won against both endpoints. These results support using measured throughput to choose the schedule. Actual same-cycle issue remains unmeasured. [LLVM machine code analyzer](https://llvm.org/docs/CommandGuide/llvm-mca.html).

To replay the model on any host with LLVM 22.1.8 on PATH, run `python3 corpora/alu-mix/model-loops.py corpora/results/hub-zen4-loop-model.json`. To capture fresh input, build with `sh corpora/alu-mix/build.sh`, then run the following on x64 under its host lock. The second command can run on another host after copying the listings directory.

```sh
node corpora/alu-mix/capture-loops.mjs build/mca/listings build/corpora/alu-mix/packed-{0,2,4}.wasm
python3 corpora/alu-mix/model-loops.py build/mca/listings
```

For the timed comparison, use the applications runner with `node --no-wasm-async-compilation --no-liftoff --no-wasm-lazy-compilation`, the corresponding packed modules, the Twitter input and `65536 134217728`.

### Nonlinear nibble circuits and PRESENT-80

A SIMD bit circuit can implement a nonlinear four-bit substitution across every nibble of a register. The transform represents each output bit as an XOR of four-input truth tables. It evaluates AND and OR within a single input nibble, and proves the final map repeats across every byte before emitting two register lookups. It also recognizes a substitution embedded inside a larger expression and preserves local values used later in the function.

The PRESENT-80 bulk encryptor in `present.ts` runs all 31 substitution and permutation rounds and the final key XOR. Each vector carries two independent 64-bit blocks. All three implementations use the same permutation and pre-expanded round keys. The plain implementation expresses the substitution as Boolean equations. The handwritten comparison uses two explicit SIMD lookups. The checker expands 80-bit keys independently, permutes individual bits according to the specification, verifies all four published test vectors and checks all 256 possible substitution bytes. [PRESENT specification and test vectors](https://www.iacr.org/archive/ches2007/47270450/47270450.pdf).

| 64 KiB workload, lookup synthesis alone | Ryzen V8 vs plain / hand | Ryzen JavaScriptCore vs plain / hand | M4 Max V8 vs plain / hand |
|---|---:|---:|---:|
| Substitution only | 3.03× / 0.98× | 5.32× / 1.13× | 2.78× / 0.94× |
| Bulk encryption, expanded keys | 1.48× / 1.00× | 1.61× / 1.07× | 1.42× / 0.95× |

The AMD64 runs used Hub’s Ryzen 7 7800X3D. The M4 Max ran under the host’s power-saving policy. Figures are medians of nine paired rounds. [V8 cipher](results/hub-nibble-gates-cipher-node-default-plain.jsonl), [JavaScriptCore cipher](results/hub-nibble-gates-cipher-bun-default-plain.jsonl), [M4 cipher](results/arm64-nibble-gates-cipher-plain.jsonl), [V8 handwritten](results/hub-nibble-gates-cipher-node-default-hand.jsonl), [JavaScriptCore handwritten](results/hub-nibble-gates-cipher-bun-default-hand.jsonl), [M4 handwritten](results/arm64-nibble-gates-cipher-hand.jsonl).

Run `npm run build:transform`, `sh corpora/alu-mix/build.sh` and `sh corpora/nibble-gates/build.sh`. In the applications runner, pass `build/corpora/nibble-gates/cipher-plain.wasm` or `cipher-hand.wasm` first and `cipher-default.wasm` second, followed by the Twitter payload and `65536 4194304`. For the standalone substitution remove the `cipher-` prefix and use `65536 134217728`.

The default transform also recognizes a packed exchange of whole bytes within each 64-bit lane and replaces it with one fixed shuffle. Masked bit exchanges remain arithmetic when their byte groups overlap or extend past the lane. On the complete encryption loop, the shuffle alone improved Ryzen/V8 by 1.09× and JavaScriptCore by 1.19× over lookup synthesis alone. In the compiled V8 function the automatic and handwritten versions each contain nine `vpshufb` and 31 `vpxor` instruction sites. [V8 isolated change](results/hub-byte-swap-node-default.jsonl), [JavaScriptCore isolated change](results/hub-byte-swap-bun-default.jsonl), [V8 native instruction counts](results/hub-present-code.json).

The ARM64 profile extracts the upper nibble with a byte-lane shift. The standalone substitution produces byte-identical Wasm to the handwritten lookup. On Ryzen/JavaScriptCore, the same change measured 0.87× the previous substitution throughput, so the x64 profile keeps its masked word shift. [ARM64 V8 comparison](results/arm64-gate-shift-default.jsonl), [Ryzen JavaScriptCore](results/hub-gate-shift-bun.jsonl).

For a scalar SWAR implementation of the same substitution, the x64 transform accepts existing `u64` shifts and Boolean operations, proves each nibble's truth table and emits a pair of vector lookups. Against the original SWAR implementation it measured 1.39× on Ryzen/V8 and 4.12× on Ryzen/JavaScriptCore. For the earlier four consecutive GF(16) doublings, the complete default optimizer measured 1.51× and 2.89× the handwritten half-SIMD, half-SWAR schedule on the same engines. [SWAR V8](results/hub-swar-gate-node.jsonl), [SWAR JavaScriptCore](results/hub-swar-gate-bun.jsonl), [mixed field schedule V8](results/hub-field-lookup-node.jsonl), [mixed field schedule JavaScriptCore](results/hub-field-lookup-bun.jsonl).

The `present80.ts` entry point takes the original ten-byte master key. Every measured call generates all 32 round keys in caller-owned scratch memory and encrypts a 64 KiB buffer. The checker compares the expanded keys and ciphertext with an independent implementation and tests overlap and memory traps in the round function. Use `key-plain.wasm` or `key-hand.wasm` as the baseline and `key-default.wasm` (portable) or `key-arm64.wasm` as the candidate. Arguments after the input payload are `65536 4194304`.

| Key expansion and 64 KiB encryption | Automatic vs same-source plain SIMD | Automatic vs handwritten lookup and shuffle |
|---|---:|---:|
| Ryzen V8, default | 1.62× | 1.00× |
| Ryzen JavaScriptCore, default | 1.90× | 1.07× |
| M4 Max V8, ARM64 target | 1.91× | 0.99× |
| M4 Max JavaScriptCore, ARM64 target | 1.92× | 1.00× |

The ARM64 results were recorded under the Mac's power-saving policy, on AC power. Host snapshots include concurrent activity from other processes, including macOS media analysis and a virtual machine. [Ryzen V8](results/hub-key-node-plain.jsonl), [Ryzen JavaScriptCore](results/hub-key-bun-plain.jsonl), [M4 V8](results/arm64-key-node-plain.jsonl), [M4 JavaScriptCore](results/arm64-key-bun-plain.jsonl), [Ryzen V8 handwritten](results/hub-key-node-hand.jsonl), [Ryzen JavaScriptCore handwritten](results/hub-key-bun-hand.jsonl), [M4 V8 handwritten](results/arm64-key-node-hand.jsonl), [M4 JavaScriptCore handwritten](results/arm64-key-bun-hand.jsonl).

### Consecutive key comparisons in json-as

An experimental pass joined 316 pairs of adjacent 64-bit literal comparisons in the Twitter model into 16-byte SIMD comparisons. It uses the original short-circuit tests at a memory-page boundary so a mismatch cannot introduce an out-of-bounds trap. In three independent nine-round comparisons against the existing x64 optimizer, whole-model parsing reached 0.99–1.00× on V8 and 0.97–1.01× on JavaScriptCore. This pass remains a buildable experiment. With the pinned model sources available, run `sh corpora/literal-pairs/build.sh` and compare `twitter-current-x64.wasm` to `twitter-literal.wasm` in the model runner. [V8 samples](results/hub-model-literal-node-2.jsonl), [JavaScriptCore samples](results/hub-model-literal-bun-2.jsonl).

### Rounded frame blending

The frame-blend kernels compute the rounded midpoint of two unsigned image planes with 8- or 16-bit samples. The plain SIMD code avoids overflow with OR, XOR, a logical shift and subtraction. The transform recognizes this expression and emits one unsigned rounding-average instruction per vector. Both functions together produce a Wasm module byte-identical to the handwritten version. The build checks every byte pair and every halfword against boundary values and its complement using widened scalar arithmetic.

On Hub's Ryzen 7 7800X3D, the 8-bit blend measured **1.53×** plain SIMD on V8 and **1.67×** on JavaScriptCore. The 16-bit blend measured **1.20×** and **1.46×** respectively. Each ratio is the median of nine paired throughput samples over 64 KiB planes. The identical-module control measured 1.00× for both functions on V8 and 1.11× and 1.07× on JavaScriptCore, showing the size of timing variation in this run. [V8 baseline](results/hub-blend-node-plain.jsonl), [JavaScriptCore baseline](results/hub-blend-bun-plain.jsonl), [V8 control](results/hub-blend-node-hand.jsonl), [JavaScriptCore control](results/hub-blend-bun-hand.jsonl).

Run `sh corpora/frame-blend/build.sh`. Under the host timing lock, run `node corpora/applications/run.mjs build/corpora/frame-blend/plain.wasm build/corpora/frame-blend/auto.wasm corpora/frame-blend/plain.ts 65536 134217728`. Use `bun` for JavaScriptCore or `hand.wasm` as the first module to repeat the control.

A second implementation zero-extends the low and high halves, adds their samples in wider lanes, rounds, and narrows back to the original pixel format. The optimizer checks that the two halves use the same inputs and the correct unsigned extensions and rounding bias. The resulting module is byte-identical to the handwritten one. On the same Ryzen and buffer size, the 8-bit and 16-bit versions measured **2.25× and 2.23×** their widened SIMD baselines on V8 and **2.09× and 2.31×** on JavaScriptCore. Repeat the command above with `widened.wasm` and `widened-auto.wasm` as the module arguments. [Widened SIMD source](frame-blend/widened.ts), [V8 timings](results/hub-widened-node.jsonl), [JavaScriptCore timings](results/hub-widened-bun.jsonl).

### Extending record borders through array methods

The record-stream kernel snapshots its input, fills both borders with their nearest edge record and reverses the result. The scalar transform follows the array returned by chained methods through a private function, so vector records retain their native 16-byte stride. On the Ryzen 7 7800X3D at 64 KiB, automatic SWAR reached **2.80× plain SIMD on V8 and 2.00× on JavaScriptCore**. Relative to the scalar fallback with packed array methods disabled, it reached 17.81× and 16.82×. A handwritten SIMD implementation combined border selection and reversal in the output loop. Automatic SWAR reached **0.51× and 0.55×** its throughput. [Native comparisons on V8](results/hub-chains-node-native.jsonl) and [JavaScriptCore](results/hub-chains-bun-native.jsonl), [scalar V8](results/hub-chains-node-swar-0.jsonl) and [JavaScriptCore](results/hub-chains-bun-swar-0.jsonl), [handwritten V8](results/hub-chains-node-hand.jsonl) and [JavaScriptCore](results/hub-chains-bun-hand.jsonl).

Run `sh corpora/packed-records/build-chains.sh` to build the four variants and compare their memory outputs, including overlapping spans. Under the host timing lock, run `node corpora/applications/run.mjs build/corpora/chains-native.wasm build/corpora/chains-swar-1.wasm corpora/frame-blend/plain.ts 65536 8388608`. Replace the first module with `chains-swar-0.wasm` or `chains-hand.wasm` for the scalar and handwritten comparisons.

### Indexed record copies and fills

A loop that addresses 16-byte records as `base + i * 16` or `base + (i << 4)` can lower to `memory.copy` or `memory.fill`. The default transform uses the bulk operation for at least 64 records once it proves the whole span fits and a forward copy would agree with Wasm's overlap semantics. Other inputs run the original loop, preserving partial writes before a trap. Shared memories keep individual accesses.

At 64 KiB on Hub, automatic copy, clear and byte fill measured **1.65×, 2.91× and 2.50×** plain SIMD on V8 and **2.01×, 2.70× and 2.70×** on JavaScriptCore. Throughput ranged from 0.98× to 1.01× the handwritten bulk operations at that size. At 64 and 256 bytes the default measured 0.92–1.03× plain SIMD across both engines. Keeping the original loop for short spans improved all 256-byte cases over the experimental unrolled fallback. [V8 plain](results/hub-indexed-guard-node-indexed-plain.jsonl), [JSC plain](results/hub-indexed-guard-bun-indexed-plain.jsonl), [V8 handwritten](results/hub-indexed-guard-node-bulk-hand.jsonl), [JSC handwritten](results/hub-indexed-guard-bun-bulk-hand.jsonl), [V8 fallback comparison](results/hub-indexed-guard-node-indexed-unrolled.jsonl), [JSC fallback comparison](results/hub-indexed-guard-bun-indexed-unrolled.jsonl).

Build with `sh corpora/bulk-memory/build.sh`. Under the host timing lock, run `node corpora/bulk-memory/run.mjs build/corpora/indexed-plain.wasm build/corpora/indexed-auto.wasm`. Use `bun` for JavaScriptCore or `bulk-hand.wasm` for the handwritten baseline. The build also produces `indexed-unrolled.wasm` with `AS_SIMD_INDEXED_BULK_UNROLL=1`.

### Short-string entry probes inside json-as

The bounded UTF-16 scan experiment groups four masks after the entry probes. It includes complete Canada, CITM and Twitter parses on V8, JavaScriptCore and Wago. [Measured throughput and reproduction](json-as/window-scan).

The owned Twitter string reader normally checks 16 UTF-16 code units at once. Two handwritten variants check four units with integer SWAR or eight with one SIMD load, then resume the existing scanner. Among 4,754 string values in the minified input, the first quote or escape appeared within four units 719 times, within eight units 1,986 times, and within sixteen units 2,827 times. Run `node corpora/json-as/string-entry/distribution.mjs ../json-as/assembly/__benches__/payloads/twitter.min.json` to reproduce the counts.

On Hub, three fresh V8 processes measured **0.976–0.987×** baseline parse throughput with the SWAR probe and **1.005–1.013×** with the SIMD probe. JavaScriptCore gave **0.990–1.047×** and **0.760–1.049×** respectively. The comparison uses the same x64 transform profile on both sides and includes allocation, garbage collection, and complete model construction. The small V8 SIMD gain and wider JavaScriptCore variation leave the existing scanner as the default. [V8 SWAR](results/hub-string-entry-node-swar-2.jsonl), [V8 SIMD](results/hub-string-entry-node-vector-2.jsonl), [JSC SWAR](results/hub-string-entry-bun-swar-2.jsonl), [JSC SIMD](results/hub-string-entry-bun-vector-3.jsonl).

After building the Twitter model, run `sh corpora/json-as/string-entry/build.sh`. The build exhausts all UTF-16 code units in every probe lane. Under the host timing lock, run `node corpora/json-as/models.mjs build/corpora/models/twitter-current-x64.wasm build/corpora/models/twitter-entry-swar.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json --schema=build/corpora/models/twitter.schema.json`. Substitute `twitter-entry-vector.wasm` or `bun` to select the other probe or engine. The runner verifies the full model against the upstream oracle and compares exact serialized outputs.

### Saturating arithmetic and stereo PCM16

The transform recognizes signed and unsigned byte and halfword arithmetic that widens both halves, adds or subtracts, and narrows with saturation. All eight operations together compile to a module byte-identical to handwritten saturating instructions. On Hub's Ryzen at 64 KiB, individual operations reached **1.44–1.55×** plain SIMD on V8 and **1.42–1.61×** on JavaScriptCore. [V8 operations](results/hub-saturating-final-node.jsonl), [JavaScriptCore operations](results/hub-saturating-final-bun.jsonl).

The stereo widener reads interleaved PCM16 frames and emits clipped values of `2L-R` and `2R-L`. Ordinary widening code fuses into a channel shuffle, saturating difference and saturating sum. Across three fresh processes per engine, four-way unrolling reached 0.931–0.937× compact-loop throughput on V8 and 1.096–1.103× on JavaScriptCore. The x64 V8 profile chooses the compact loop, compiling to the handwritten module byte for byte. The JavaScriptCore profile unrolls. On 64 KiB the tuned versions reached **2.29×** and **2.16×** the original widened SIMD implementation respectively. [V8 tuned](results/hub-stereo-tuned-node.jsonl), [JavaScriptCore tuned](results/hub-stereo-tuned-bun.jsonl), [V8 loop comparison](results/hub-stereo-node-compact-2.jsonl), [JavaScriptCore loop comparison](results/hub-stereo-bun-compact-2.jsonl).

Run `sh corpora/saturating-mix/build.sh` for the Wasm files and independent scalar output checks. Under the host timing lock, run `node corpora/applications/run.mjs build/corpora/saturating-mix/stereo-plain.wasm build/corpora/saturating-mix/stereo-v8.wasm corpora/saturating-mix/stereo.ts 65536 134217728`. Use `bun` and `stereo-jsc.wasm` for JavaScriptCore. For the eight standalone operations, use `plain.wasm`, `auto.wasm` and `corpora/saturating-mix/index.ts`.

### Pointer updates in multi-input loops

Six standalone programs in the portable cohort produced byte-identical Wasm with and without the transform: PCM mix, PCM residual, luma blend, horizontal maximum, bitmap difference, and RAID parity. The earlier JavaScriptCore comparison measured these identical binaries at 0.90–0.92×. Assigning 1.00× to those six identical pairs gives a 24-program geometric mean of 1.79× on JavaScriptCore and 1.78× on V8. The original timing rows remain available for examining measurement variability. [Standalone V8](results/hub-standalone-node-native-default.jsonl), [standalone JavaScriptCore](results/hub-standalone-bun-native-default.jsonl).

The pointer experiment compiles the same six functions with either separate advancing pointers or invariant input offsets relative to the output pointer. It preserves load and store order, including overlap and partial writes on a trap. The main loop restores each input pointer before the tail, including when the caller uses its final value. Set `AS_SIMD_RELATIVE_POINTERS=1` to test the alternative on eligible unrolled loops.

On Ryzen at 64 KiB, four-way unrolling with separate pointers reached **1.16× plain SIMD on V8 and 1.36× on JavaScriptCore**, averaged geometrically across the six programs. With relative pointers the ratios were **1.08× and 1.29×**. These comparisons ran four fresh processes per engine and candidate, alternating which module was loaded first. The ratio is the geometric mean of the four paired medians, inverted for runs with reversed arguments. An identical-module control measured **1.000× on V8 and 0.978× on JavaScriptCore**. [V8 separate](results/hub-balanced-node-separate-4.jsonl), [JSC separate](results/hub-balanced-bun-separate-4.jsonl), [V8 relative](results/hub-balanced-node-relative-4.jsonl), [JSC relative](results/hub-balanced-bun-relative-4.jsonl), [V8 control](results/hub-balanced-node-plain.jsonl), [JSC control](results/hub-balanced-bun-plain.jsonl).

Build with `sh corpora/relative-pointers/build.sh`. Under the timing lock, run `node corpora/relative-pointers/compare.mjs build/corpora/relative-pointers/plain.wasm build/corpora/relative-pointers/separate-4.wasm corpora/applications/buffers.ts`. Use `bun` for JavaScriptCore. Each output row includes both binary hashes, the input hash, and the samples in both orders.

Across the complete 24-program module at 64 KiB, enabling ordered four-way unrolling for eligible portable multi-input loops reached **1.89× plain SIMD and 1.52× handwritten** on Ryzen/V8. JavaScriptCore measured **1.97× and 1.09×** respectively. Relative to the previous portable schedule the full-cohort geometric means were 1.033× and 1.083×. Sixteen V8 and eighteen JavaScriptCore kernels met 1.5× against plain SIMD. These rows use the original paired runner, with all 24 exports in one Wasm module and the same source-byte payload across variants. [V8 plain](results/hub-portable-streams-node-plain.jsonl), [V8 handwritten](results/hub-portable-streams-node-hand.jsonl), [V8 previous](results/hub-portable-streams-node-control.jsonl), [JSC plain](results/hub-portable-streams-bun-plain.jsonl), [JSC handwritten](results/hub-portable-streams-bun-hand.jsonl), [JSC previous](results/hub-portable-streams-bun-control.jsonl). Rebuild the four `cohort-*.wasm` modules with the same build script. Benchmark using `corpora/applications/run.mjs` with `cohort-candidate.wasm` second, `corpora/applications/buffers.ts` as the payload and `65536 67108864` as the lengths.

The portable candidate is available with `AS_SIMD_PORTABLE_STREAMS=1`. With each program compiled separately, it reached **1.87× plain SIMD and 1.50× handwritten** on Ryzen/V8 and **1.93× and 1.10×** on JavaScriptCore. The 24-export candidate reached **1.78×** plain SIMD at 1 MiB and **1.64×** at 16 MiB on V8. The larger runs used the Twitter payload. For standalone builds, run `node corpora/loop-constants/individual.mjs build`, then `node corpora/loop-constants/individual.mjs build-streams`; benchmark with `node corpora/loop-constants/individual.mjs run native streams PATH_TO_TWITTER_JSON` under the timing lock. [Standalone V8 plain](results/hub-standalone-streams-node-native.jsonl), [V8 hand](results/hub-standalone-streams-node-hand.jsonl), [standalone JSC plain](results/hub-standalone-streams-bun-native.jsonl), [JSC hand](results/hub-standalone-streams-bun-hand.jsonl), [1 MiB](results/hub-portable-streams-1048576.jsonl), [16 MiB](results/hub-portable-streams-16777216.jsonl).

On the M4 Max, separate pointers with two-, four- and eight-way unrolling reached **0.71×, 0.74× and 0.73×** plain SIMD over the six affected loops. The measurements used Node on AC power under the host's power-saving policy. The portable build retains the compact schedule, while the x64 target uses four-way unrolling. Use `AS_SIMD_TARGET=native` for deployment on the same architecture as the compiler process. [M4 two-way](results/arm64-cursors-node-separate-2.jsonl), [M4 four-way](results/arm64-cursors-node-separate-4.jsonl), [M4 eight-way](results/arm64-cursors-node-separate-8.jsonl).

The balanced M4 confirmation measured **0.733×** for four-way unrolling and **1.004×** for the identical-binary control. The host was on AC power with concurrent virtual-machine, media analysis and indexing activity. Both module orders and all four trials are included in each result. [Balanced M4 schedule](results/arm64-balanced-node-separate-4.jsonl), [M4 control](results/arm64-balanced-node-plain.jsonl).

### Frame differences for signed and unsigned samples

The frame-difference kernels compute the magnitude of the difference between corresponding image or audio samples. Widening preserves the difference across the entire signed range, including the distance from −32768 to 32767. The transform recognizes the two widened absolute differences followed by unsigned narrowing. It emits a maximum, minimum and subtraction in the original lane width. Signed samples use signed extrema and the result fits the unsigned output lane. The four functions compile to the same Wasm bytes as their handwritten counterparts.

On Hub's Ryzen 7 7800X3D, 64 KiB buffers yielded the following throughput ratios against the original widened SIMD, each from nine paired rounds. The build checks every byte pair and every halfword value against seven boundary or complementary inputs. [V8 samples](results/hub-residual-node.jsonl), [JavaScriptCore samples](results/hub-residual-bun.jsonl).

| Sample type | V8 | JavaScriptCore |
|---|---:|---:|
| Unsigned byte | 1.47× | 1.47× |
| Signed byte | 1.55× | 1.63× |
| Unsigned halfword | 1.45× | 1.47× |
| Signed halfword | 1.52× | 1.61× |

On the M4 Max, the same four kernels reached 1.25–1.26× on V8 and 1.89–1.91× on JavaScriptCore. The host reported AC power under its power-saving policy. VM and build processes were active during the measurements. [M4 V8](results/arm64-residual-node.jsonl), [M4 JavaScriptCore](results/arm64-residual-bun.jsonl).

A second handwritten implementation performs two unsigned saturating subtractions and ORs the results. Signed inputs first require a sign-bit bias. Relative to this version, extrema and subtraction delivered 1.01× for unsigned and 1.55× for signed inputs on V8, and 1.10–1.11× across all four on JavaScriptCore. Desktop applications were active during the Hub runs. [V8 saturation comparison](results/hub-residual-saturated-node.jsonl), [JavaScriptCore saturation comparison](results/hub-residual-saturated-bun.jsonl).

Build with `sh corpora/frame-difference/build.sh`. Under the timing lock, run `node corpora/applications/run.mjs build/corpora/frame-difference/plain.wasm build/corpora/frame-difference/auto.wasm corpora/frame-difference/index.ts 65536 134217728`. Use `bun` for JavaScriptCore or `saturated.wasm` for the alternate implementation.

### Grouped packing in the installed utf-as encoder

For the ordinary utf-as UTF-16-to-UTF-8 entry point, the default transform recognizes a loop path that tests two vectors under the same mask, narrows them to bytes, writes them, and advances both cursors. It tests eight vectors together, packs four outputs, and resumes the original loop at the first group containing an exceptional lane. It checks the memory bounds and overlap before entering the new loop and preserves the original scratch locals at exit. Shared memories keep the original scheduling.

On the Ryzen 7 7800X3D, the default transform reached **2.76× plain SIMD on V8** for the complete ASCII encode call in either module order. JavaScriptCore measured **1.82× and 1.94×**. Multilingual encoding reached **1.06×** on V8 and **0.98–1.00×** on JavaScriptCore. Each module order used a fresh process and nine paired rounds. These results use the installed utf-as package and include the scalar tail. [V8 forward](results/hub-utf-pack-portable-forward-node.jsonl), [V8 reverse](results/hub-utf-pack-portable-reverse-node.jsonl), [JavaScriptCore forward](results/hub-utf-pack-portable-forward-bun.jsonl), [JavaScriptCore reverse](results/hub-utf-pack-portable-reverse-bun.jsonl).

With the x64 profile, enabling this rule alone delivered **2.14× and 1.89×** ASCII encode throughput on V8 and JavaScriptCore. The automatic loop reached **0.99× and 0.95×** a handwritten 64-code-unit fast path on these engines. The handwritten version can consume the final complete group because the author knows the semantics of the separate tail loop. The automatic version respects the original loop's extra margin. [V8 isolated](results/hub-utf-pack-control-node.jsonl), [JavaScriptCore isolated](results/hub-utf-pack-control-bun.jsonl), [V8 handwritten](results/hub-utf-pack-hand-node.jsonl), [JavaScriptCore handwritten](results/hub-utf-pack-hand-bun.jsonl).

On the M4 Max, enabling grouped packing in the portable profile reached **2.27× on V8 and 2.11× on JavaScriptCore** for ASCII encoding. Multilingual encoding measured 0.97× and 1.00× respectively. The host reported AC power under the power-saving policy, with an active VM and Git process during the capture. [M4 V8 isolated](results/arm64-utf-pack-node.jsonl), [M4 JavaScriptCore isolated](results/arm64-utf-pack-bun.jsonl).

Run `sh corpora/utf-as/ascii-prefix/build.sh` with the pinned utf-as sibling. It checks return values, traps and written memory on partial groups, unaligned and overlapping buffers, malformed input and page ends. It also verifies that the ordinary installed transform produces the measured portable module byte for byte. Under the host timing lock, run `node corpora/utf-as/run.mjs build/corpora/installed-utf-native.wasm build/corpora/utf-pack-portable-1.wasm` after building the plain module with `sh corpora/utf-as/build-installed.sh`. Use `AS_SIMD_PACK_PREFIX=0` to disable the rule.

Four complete JSON documents from the pinned json-as corpus also serve as transcoder inputs. These measurements cover encoding their full UTF-16 text with utf-as. Each timed variant first produced byte-for-byte Node UTF-8 output. [Portable V8](results/hub-documents-default-node.jsonl), [portable JavaScriptCore](results/hub-documents-default-bun.jsonl).

| Document | Default / plain SIMD, V8 | Default / plain SIMD, JavaScriptCore |
|---|---:|---:|
| Canada | 2.36× | 1.65× |
| CITM catalog | 1.24× | 1.00× |
| Twitter | 1.14× | 0.93× |
| Chinese poetry | 1.13× | 1.00× |

Two experimental schedules retry grouped packing after a successful 16-unit store. With `AS_SIMD_PACK_PLACEMENT=resume` the x64 build retries immediately. With `spaced` it lets the original loop advance at least another 128 code units between attempts. Against plain SIMD, spaced retries reached 2.16×/1.70× on CITM and 1.46×/1.18× on Twitter (V8/JavaScriptCore). Poetry measured 1.10×/0.93×. The portable default continues to probe at loop entry. [Immediate retries, V8](results/hub-documents-native-node.jsonl), [immediate retries, JavaScriptCore](results/hub-documents-native-bun.jsonl), [spaced, V8](results/hub-spaced-native-node.jsonl), [spaced, JavaScriptCore](results/hub-spaced-native-bun.jsonl).

To repeat a document comparison under the timing lock, run `node corpora/utf-as/ascii-prefix/documents.mjs build/corpora/installed-utf-native.wasm build/corpora/utf-pack-portable-1.wasm ../json-as/assembly/__benches__/payloads/{canada,citm_catalog,twitter,poet}.min.json` from a shell supporting brace expansion. Substitute `utf-ascii-resume.wasm` or `utf-ascii-spaced.wasm` for the second module to reproduce the experimental schedules.

### Composing fixed byte permutations

Mirroring BGRA pixels while converting them to RGBA normally takes two rearrangements. Unpacking four big-endian 24-bit fields from a 16-byte record into little-endian 32-bit fields also takes two steps, including zero padding. The transform composes consecutive strict swizzles with constant indices. Each result lane selects its original input byte or zero, and the input expression executes once. An identity permutation returns the original input. With the ordinary transform enabled, the original two-step programs and handwritten single-swizzle programs compile to byte-identical Wasm.

| Ryzen 7 7800X3D, 64 KiB | V8 vs plain SIMD | V8 vs fusion disabled | JavaScriptCore vs plain SIMD | JavaScriptCore vs fusion disabled |
|---|---:|---:|---:|---:|
| Mirror and convert pixels | 2.11× | 1.25× | 1.11× | 1.09× |
| Unpack 24-bit fields | 2.11× | 1.27× | 1.11× | 1.08× |

With the default loop scheduling, both kernels exceeded their handwritten single-swizzle implementations by 1.25–1.28× on V8 and 1.03–1.15× on JavaScriptCore. Timings are nine paired rounds with other desktop processes active. [V8 plain](results/hub-final-permutation-plain-node.jsonl), [JavaScriptCore plain](results/hub-final-permutation-plain-bun.jsonl), [V8 isolated](results/hub-final-permutation-control-node.jsonl), [JavaScriptCore isolated](results/hub-final-permutation-control-bun.jsonl), [V8 handwritten](results/hub-final-permutation-hand-node.jsonl), [JavaScriptCore handwritten](results/hub-final-permutation-hand-bun.jsonl).

An alternative uses a two-input immediate shuffle with an all-zero second input. With identical loop settings it measured 0.82× and 0.55× the single-swizzle version on V8 and 0.97× and 0.91× on JavaScriptCore. The default emits a single swizzle. Set `AS_SIMD_PERMUTATIONS=shuffle` to try the immediate shuffle, or `AS_SIMD_PERMUTATIONS=0` to disable fusion. [V8 instruction comparison](results/hub-permutation-swizzle-node.jsonl), [JavaScriptCore instruction comparison](results/hub-permutation-swizzle-bun.jsonl).

Build and check the kernels with `sh corpora/byte-permutations/build.sh`. Under the host lock, run `node corpora/applications/run.mjs build/corpora/byte-permutations/plain.wasm build/corpora/byte-permutations/auto.wasm corpora/byte-permutations/index.ts 65536 134217728`. Substitute `bun` for JavaScriptCore or `control.wasm` for the baseline to isolate fusion.

### Copying inline fields between records

These programs transfer a 16-byte vector field between 32-byte sample records and 48-byte frame records in either direction. The field sits at offset 16 in a sample and 32 in a frame. The other fields and padding keep their original bytes. Plain SIMD and automatic SWAR use the same generic AssemblyScript assignment. The handwritten SWAR implementation loads both words before storing either, which also preserves overlapping transfers.

In a scalar build, the transform recognizes a call from a registered inline field getter directly into a registered setter. It evaluates both receivers in source order and uses two integer loads and two integer stores, including their original field offsets. The high-word store checks the destination before the low word can change. A boxed value that escapes this assignment still follows the ordinary field accessor path. For private temporary GC roots, the transform preserves the root slot and clears it after the reads. When the compiler initialized the only root of a leaf function to zero, the copy can skip the repeated clear.

| Ryzen 7 7800X3D, 64 KiB spans | SWAR vs boxed, V8 / JSC | SWAR vs handwritten SWAR, V8 / JSC | SWAR vs native SIMD, V8 / JSC |
|---|---:|---:|---:|
| Expand frames | 46.89× / 39.18× | 1.00× / 1.07× | 0.87× / 0.97× |
| Collect samples | 47.93× / 43.30× | 1.00× / 1.00× | 0.86× / 0.88× |

Results are medians of nine paired rounds on Hub. Eliminating the repeated root clear gained 1.10–1.15× over keeping it. [Boxed V8](results/hub-final-inline-boxed-node.jsonl), [boxed JSC](results/hub-final-inline-boxed-bun.jsonl), [handwritten V8](results/hub-final-inline-hand-node.jsonl), [handwritten JSC](results/hub-final-inline-hand-bun.jsonl), [native V8](results/hub-final-inline-plain-node.jsonl), [native JSC](results/hub-final-inline-plain-bun.jsonl), [root clear V8](results/hub-final-inline-clear-node.jsonl), [root clear JSC](results/hub-final-inline-clear-bun.jsonl).

Run `sh corpora/record-copy/build.sh` to build the native, scalar and handwritten variants, including a stub-runtime scalar build, and check the entire output span against a byte oracle. Under the host timing lock, run `node corpora/applications/run.mjs build/corpora/record-copy/plain.wasm build/corpora/record-copy/auto.wasm corpora/record-copy/index.ts 65536 8388608`. Substitute `hand.wasm`, `boxed.wasm` or `clear.wasm` for the first module to repeat the other comparisons. Set `AS_SIMD_FIELD_COPIES=0` to keep boxed transfers or `AS_SIMD_FIELD_COPIES=clear` to retain the repeated GC slot clear.


A separate handwritten implementation uses a fixed-length `memory.copy` for each field and checks for address wrap before adding the field offsets. The automatic two-word implementation reached 2.04× and 1.89× its throughput on Ryzen/V8 for expansion and collection respectively. JavaScriptCore measured 1.67× and 1.66×. Use `bulk.wasm` as the first module in the command above. [Bulk V8](results/hub-inline-bulk-node.jsonl), [bulk JavaScriptCore](results/hub-inline-bulk-bun.jsonl).

### Horizontal sums of packed flags

For a word containing at most one low bit per lane, multiplying by repeated lane ones and taking the high lane sums the flags. The transform replaces this with a population count. When two shifted bit tests feed the mask, it can move the mask and align the operands once. This removes a shift in the UTF-8 continuation-byte classifier. The rewrite applies to existing 32- and 64-bit SWAR source and requires no SIMD extension.

On the Ryzen 7 7800X3D at 64 KiB, throughput relative to each baseline was:

| Program | V8 vs original SWAR | JSC vs original SWAR | V8 vs hand SWAR | JSC vs hand SWAR | V8 vs plain SIMD | JSC vs plain SIMD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Count UTF-8 continuation bytes | 1.45× | 1.48× | 1.00× | 1.00× | 0.55× | 0.60× |
| Count negative PCM samples | 1.65× | 1.65× | 1.00× | 1.01× | 1.01× | 0.68× |

The SIMD baselines use a lane bitmask and scalar population count. The UTF-8 loop counts continuation-shaped bytes in arbitrary data. It does not validate a UTF-8 stream. Build and check with `npm run build:transform && sh corpora/flag-counts/build.sh`. To reproduce a pair, run `node corpora/applications/run.mjs build/corpora/flag-counts/plain.wasm build/corpora/flag-counts/auto.wasm corpora/frame-blend/plain.ts 65536 134217728` under the host timing lock. Substitute `hand` or `simd` for the baseline and `bun` for JavaScriptCore. Set `AS_SIMD_FLAG_COUNTS=0` to disable the rewrite. [V8 SWAR](results/hub-flags-node-plain.jsonl), [JSC SWAR](results/hub-flags-bun-plain.jsonl), [V8 handwritten](results/hub-flags-node-hand.jsonl), [JSC handwritten](results/hub-flags-bun-hand.jsonl), [V8 SIMD](results/hub-flags-node-simd.jsonl), [JSC SIMD](results/hub-flags-bun-simd.jsonl).

The ARM64 speed profiles also pack four word masks into one reduction for
negative PCM32 samples and float32 clipping. [Throughput and reproduction](flag-counts).

Applying the x64 transform directly to the two ordinary AssemblyScript SIMD functions increased throughput against the identical source compiled with plain ASC. UTF-8 continuation counting reached **1.37× on V8 and 1.55× on JSC**. Negative PCM counting reached **1.25× and 1.35×**. These ratios measure the full SIMD profile. The flag-sum rewrite above applies to the scalar source. Reproduce with the same runner and `simd.wasm` versus `simd-auto.wasm`. [V8 SIMD before and after](results/hub-flags-node-native.jsonl), [JSC SIMD before and after](results/hub-flags-bun-native.jsonl).

### Sampling the complete json-as models

The decimal-fold experiment recognizes checked integer folds and compares automatic GP and SIMD schedules with handwritten fraction assembly. [Complete Canada model throughput and reproduction](json-as/decimal-fold).

On Ryzen/V8 the Canada parser spent 954 of 6,786 sampled leaf frames in its fixed-precision coordinate-pair reader and 766 in the general SWAR floating-point element reader. The GC sweep interrupt accounted for 1,417 samples. For CITM that interrupt accounted for 801 of 3,167 parse samples. For Twitter the string reader led with 115 of 651. On the serialization side, 4,210 of 4,224 Canada samples landed in the generated serializer, which contains inlined helpers. Function-level sampling does not distinguish those helpers. [Six profiles with per-function counts and binary hashes](results/hub-owned-profiles.jsonl).

Rebuild with `AS_SIMD_MODEL_VARIANTS=sample-x64 node corpora/json-as/build-models.mjs canada citm_catalog twitter` from the pinned workspace. For a profile, run the command below under the host timing lock. Change the phase to `serialize` for the writer. The captures used 800 iterations for Canada and Twitter and 2,000 for CITM after 32 warmup iterations.

```sh
node corpora/json-as/profile-model.mjs build/corpora/models/canada-sample-x64.wasm \
  ../json-as/assembly/__benches__/payloads/canada.min.json parse \
  build/corpora/models/canada-sample-x64.wat 800
```

A handwritten decimal parser replaces four eight-digit reads in the upstream float-array reader. It validates all eight UTF-16 lanes, forms decimal pairs with a signed 16-bit SIMD dot product, and finishes with a shuffle, addition and scalar multiply. Against the existing x64 transform, the two module orders gave **1.005–1.008× parse throughput on V8 and 1.011–1.040× on JavaScriptCore**. Relative to plain SIMD, the entire experimental build measured **1.011× and 1.042×** respectively. The small whole-model gains leave this as an experiment. [V8 forward](results/hub-decimal-node-forward.jsonl), [reverse](results/hub-decimal-node-reverse.jsonl), [JSC forward](results/hub-decimal-bun-forward.jsonl), [reverse](results/hub-decimal-bun-reverse.jsonl), [V8 plain](results/hub-decimal-node-native.jsonl), [JSC plain](results/hub-decimal-bun-native.jsonl).

Run `sh corpora/json-as/decimal-block/build.sh` after generating the models. It checks every UTF-16 value in every lane against an independent decimal oracle. To reproduce the full-model measurement, use the owned-model runner under the timing lock with `canada-sample-x64.wasm` and `canada-decimal.wasm`, the minified Canada payload, and `--schema=build/corpora/models/canada.schema.json`.

### Packed links in the incremental collector

The Wasm32 collector stores a tagged next pointer and a previous pointer in adjacent 32-bit fields. Two handwritten variants change how it links objects. The first packs both values into a single 64-bit store. The second also reads both with one 64-bit load when unlinking. Each variant preserves the collector budget, object layout and linked-list order. The source injection applies only to the benchmark build.

| Full-model parse throughput vs the x64 transform | Canada | CITM | Twitter |
| --- | ---: | ---: | ---: |
| V8, packed store | 0.992× | 0.987× | 0.993× |
| V8, packed load and store | 0.996× | 1.008× | 0.994× |
| JavaScriptCore, packed store | 1.008× | 0.974× | 0.997× |
| JavaScriptCore, packed load and store | 0.998× | 1.076× | 0.997× |

Each entry combines two fresh processes with reversed module order, taking the geometric mean of the two paired median throughput ratios after orienting both toward the candidate. The initial 1.076× CITM result on JavaScriptCore fell to **0.983× and 0.994×** across two more pairs. Relative to plain SIMD the entire candidate build measured **1.015× and 1.018×** on that workload. The packed header accesses showed no repeatable improvement that warranted changing the default transform. [Initial CITM pair](results/hub-links-citm_catalog-bun-both-forward.jsonl), [reversed](results/hub-links-citm_catalog-bun-both-reverse.jsonl), [second pair](results/hub-links-repeat-2-sample-x64-forward.jsonl), [third pair](results/hub-links-repeat-3-sample-x64-forward.jsonl), [plain SIMD](results/hub-links-repeat-3-native-forward.jsonl).

Build the three sample models as above, then run `sh corpora/json-as/collector-links/build.sh`. The check retains seven owned models, rotates which one gets replaced, forces full collections, then verifies serialized bytes against the ordinary collector. To reproduce timing in a staging directory, put the three modules for each model, its schema, minified input and upstream oracle there alongside the corpus runner scripts. Run `sh corpora/json-as/collector-links/measure.sh MODEL` under the host timing lock. The full-model runner also checks each parsed value against the upstream oracle before collecting paired samples.

### Managed records with inline vector fields

A 64-record history buffer exercises ordinary AssemblyScript classes with a sequence number and a `v128` sample. Capture reads a vector from input, stores it in a record, and extracts one lane. Copy reads the sample, copies it to a second record, clears the original, and extracts a lane from the copy. The build checks all 16 bytes of every record after collection against an independent oracle, including records reused in later loop iterations.

| Ryzen 7 7800X3D, 64 KiB | SWAR vs prior boxed fallback, V8 / JSC | SWAR vs hand SWAR, V8 / JSC | SWAR vs plain SIMD, V8 / JSC | SIMD with transform vs plain SIMD, V8 / JSC |
| --- | ---: | ---: | ---: | ---: |
| Capture | 20.8× / 19.2× | 0.76× / 0.77× | 0.64× / 0.66× | 1.01× / 1.33× |
| Copy | 25.5× / 23.4× | 1.28× / 1.28× | 0.78× / 0.78× | 1.00× / 1.08× |

Native and hand comparisons combine two fresh processes with reversed module order using the geometric mean of paired median throughput ratios oriented toward the candidate. The boxed comparison uses one nine-round pair. Inline layout alone still allocates a box when reading a vector as a value. Fusing the field operations improved throughput **39–51×** over the layout-only variant. The scalar transform emits two-word transfers and keeps an escaping vector snapshot independent of later writes. It preserves the explicit SWAR high-word result of a load or splat. [V8 boxed](results/hub-managed-final-node-boxed-forward.jsonl), [JSC boxed](results/hub-managed-final-bun-boxed-forward.jsonl), [V8 hand](results/hub-managed-final-node-hand-forward.jsonl), [JSC hand](results/hub-managed-final-bun-hand-forward.jsonl), [V8 SIMD before and after](results/hub-managed-final-node-simd-forward.jsonl), [JSC SIMD before and after](results/hub-managed-final-bun-simd-forward.jsonl).

Run `npm run build:transform && sh corpora/managed-records/build.sh`. For timing, compare the desired two modules under the host lock with `node corpora/applications/run.mjs build/corpora/managed-records/native.wasm build/corpora/managed-records/auto.wasm corpora/frame-blend/plain.ts 65536 8388608`. Use 134217728 bytes per round for the SIMD-to-SIMD pair. In scalar builds, `AS_SIMD_MANAGED_FUSION=0` isolates the field layout change and `AS_SIMD_MANAGED_FIELDS=0` reproduces the earlier boxed layout.

### Integer lane clamps

The three kernels clamp video bytes, signed PCM samples, and fixed-point coordinates. The ordinary SIMD source selects a comparison operand with `v128.bitselect`. The transform recognizes signed and unsigned 8-, 16-, and 32-bit integer comparisons in either operand order. It emits a lane minimum or maximum when both selected values match the comparison operands. Floating-point comparisons and partial-bit masks keep their original behavior.

| Throughput vs same-source plain SIMD on Ryzen, 64 KiB | V8 | JavaScriptCore |
| --- | ---: | ---: |
| Video levels | 2.71× | 2.59× |
| PCM limiter | 2.19× | 2.18× |
| Fixed-point coordinates | 2.20× | 2.10× |

With the rest of the transform enabled in both builds, the clamp rule alone measured 2.16–2.72× on V8 and 1.62–2.32× on JavaScriptCore. Against explicit handwritten min/max compiled with plain ASC, the automatic version measured 0.97–0.99× on V8 and 1.44–1.51× on JavaScriptCore. Compiling both sources with as-simd produced byte-identical Wasm. Each throughput ratio combines two fresh processes with opposite module order, taking the geometric mean of their paired medians oriented toward the candidate. [V8 plain](results/hub-clamp-node-plain-forward.jsonl), [V8 reversed](results/hub-clamp-node-plain-reverse.jsonl), [JSC plain](results/hub-clamp-bun-plain-forward.jsonl), [JSC reversed](results/hub-clamp-bun-plain-reverse.jsonl), [V8 isolated](results/hub-clamp-node-control-forward.jsonl), [JSC isolated](results/hub-clamp-bun-control-forward.jsonl).

Run `npm run build:transform && sh corpora/lane-clamp/build.sh` to build all variants, compare the automatic and handwritten modules byte-for-byte, and check overlapping and unaligned buffers against a scalar oracle. Under the host timing lock, run `node corpora/applications/run.mjs build/corpora/lane-clamp/plain.wasm build/corpora/lane-clamp/auto.wasm corpora/frame-blend/plain.ts 65536 134217728`. Substitute `bun` for JavaScriptCore and swap module order for the reverse pair. Set `AS_SIMD_LANE_CLAMP=0` to disable the rule.

### Thresholds over selected labels

The transform can remove constant label selection followed by an integer comparison. The confidence, audio status, and field validation kernels compare stock SIMD, handwritten SIMD, optimized SIMD, and SIMD-free profiles. [Source, correctness checks, and reproduction commands](bit-select/label-threshold.md).

### Signed integer magnitude

Four kernels compute the magnitude of signed samples at byte, halfword, word, and doubleword width. For a sign mask `s = x >> (width - 1)`, the integer expressions `(x ^ s) - s` and `(x + s) ^ s` implement wrapping absolute value. The transform replaces the arithmetic with the corresponding SIMD `abs` instruction. It retains any observable input assignment and any subsequent use of the sign mask. The most-negative lane keeps its original bit pattern.

Comparisons against zero and the minimum signed value can test the
original lane directly, on both native SIMD and packed words. With
`AS_SIMD_MAGNITUDE_THRESHOLDS=range`, an interior unsigned magnitude
comparison rotates the signed interval into one unsigned comparison.
This includes the PCM16 clip predicate in the packed monitor. The
qualification checks all 256 byte codes and 65,536 halfword codes for
each applicable kernel, including signed minima and loads that trap.
[Comparison kernels](word-lane-algebra/magnitude-threshold.ts).

| Ryzen 7 7800X3D, 64 KiB | vs plain SIMD, V8 / JSC | vs handwritten abs compiled with plain ASC, V8 / JSC |
| --- | ---: | ---: |
| Byte gradients | 3.47× / 2.71× | 1.18× / 1.64× |
| 16-bit PCM | 1.39× / 2.15× | 1.21× / 1.71× |
| 32-bit coefficients | 1.46× / 2.21× | 1.26× / 1.77× |
| 64-bit coefficients | 1.89× / 2.68× | 1.30× / 1.60× |

Each ratio combines nine paired rounds in each of two fresh processes with opposite module order. Enabling the magnitude rewrite alone improved throughput by 1.10–3.48× on V8 and 1.42–2.52× on JavaScriptCore. The handwritten and automatically rewritten sources produce byte-identical Wasm under the same transform. [V8 plain](results/hub-magnitude-node-plain-forward.jsonl), [V8 reversed](results/hub-magnitude-node-plain-reverse.jsonl), [JSC plain](results/hub-magnitude-bun-plain-forward.jsonl), [JSC reversed](results/hub-magnitude-bun-plain-reverse.jsonl), [V8 isolated](results/hub-magnitude-node-control-forward.jsonl), [JSC isolated](results/hub-magnitude-bun-control-forward.jsonl).

Run `npm run build:transform && sh corpora/lane-magnitude/build.sh` to compile, check all four kernels against a scalar oracle, and verify binary equality. The checks include signed extrema, unaligned input and overlapping output. Under the host timing lock, run `node corpora/applications/run.mjs build/corpora/lane-magnitude/plain.wasm build/corpora/lane-magnitude/auto.wasm corpora/frame-blend/plain.ts 65536 134217728`. Substitute `bun` for JavaScriptCore and swap the modules for the reversed run. Set `AS_SIMD_LANE_MAGNITUDE=0` to disable the rewrite.

### Selecting lane extrema with Boolean masks

For integer vectors, `x ^ ((x ^ y) & (x < y))` takes the larger lane from the two inputs. Reversing the comparison takes the smaller lane. The portable transform recognizes signed and unsigned 8-, 16- and 32-bit lanes and preserves the original input evaluations. The build checks either operand order in the XOR blend and complementary AND/AND-NOT masks joined with OR. Each form of the three kernels compiles to the **same Wasm bytes** as the hand-written minimum or maximum with no transform. [AssemblyScript kernels](bit-select/extrema.ts). With the rule disabled, the output matches the plain Boolean implementation byte-for-byte.

| 64 KiB kernel | Ryzen/V8 vs plain | Ryzen/JavaScriptCore vs plain |
|---|---:|---:|
| Pixel maximum, unsigned bytes | 1.48× | 1.30× |
| Sample minimum, signed 16-bit | 1.19× | 1.15× |
| Counter maximum, unsigned 32-bit | 1.42× | 1.30× |

In a horizontal three-pixel median filter, four dependent min/max operations implement a sliding window over a grayscale row. At 64 KiB the optimized filter delivered **2.68× the throughput of the original Boolean SIMD on V8 and 2.17× on JavaScriptCore**. At 1 MiB the ratios were **2.78× and 2.13×**. The modules from the optimizer and the handwritten version were byte-identical. An independent scalar oracle checks every output byte and verifies overlapping rows and partial writes when the final window traps. [Filter source](bit-select/median.ts), [V8 64 KiB](results/hub-median-node-65536-plain.jsonl), [JavaScriptCore 64 KiB](results/hub-median-bun-65536-plain.jsonl), [V8 1 MiB](results/hub-median-node-1048576-plain.jsonl), [JavaScriptCore 1 MiB](results/hub-median-bun-1048576-plain.jsonl).

Each entry combines the paired medians from two separate processes with opposite module orders. The identical-binary control for sample minimum measured 0.91× on JavaScriptCore, so small timing differences are uncertain. The simpler substitution of a single `v128.bitselect` for Boolean arithmetic on arbitrary masks averaged 0.98–1.00× across the two orders for both kernels and engines. The portable and x64 profiles keep the original arbitrary-mask arithmetic. [V8 forward](results/hub-masked-extrema-node-plain-forward.jsonl), [V8 reverse](results/hub-masked-extrema-node-plain-reverse.jsonl), [JavaScriptCore forward](results/hub-masked-extrema-bun-plain-forward.jsonl), [JavaScriptCore reverse](results/hub-masked-extrema-bun-plain-reverse.jsonl), [handwritten control](results/hub-masked-extrema-bun-hand-forward.jsonl).

On the M4 Max with V8, the arbitrary-mask substitution reached **1.14×** for merging bit planes and **1.17×** for replacing negative samples. The explicit ARM64 profile selects this rewrite and reproduces the handwritten Wasm byte-for-byte. The three lane extrema reached 1.19×, 1.17× and 1.17× plain SIMD respectively. The host was on battery at 74% under its power-saving policy, with a running VM and concurrent compiler activity. [Bit selection](results/arm64-bit-select-0.jsonl), [reverse order](results/arm64-bit-select-1.jsonl), [extrema](results/arm64-bit-select-plain.jsonl).

On Ryzen, TurboFan compiled the general bit selection into three vector Boolean instructions per block. For the fused pixel maximum it emitted a single `vpmaxub` per vector block. The sample minimum and counter maximum used `vpminsw` and `vpmaxud` respectively. The recorded functions each contain four copies of the block. Reproduce the counts with `node corpora/alu-mix/native-instructions.mjs build/corpora/bit-select/{0,1,plain,auto}.wasm` in a shell with brace expansion on x64 V8. [Native instruction counts and Wasm hashes](results/hub-masked-extrema-code.json).

Run `npm run build:transform && sh corpora/bit-select/build.sh` to compile and check both experiments. Under the host timing lock, invoke the paired runner as follows. Repeat with the two module paths exchanged and with Bun for JavaScriptCore.

```sh
node corpora/applications/run.mjs build/corpora/bit-select/plain.wasm build/corpora/bit-select/auto.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json 65536 134217728
```

### What the mixed scheduler contributed

For the current x64 build, disabling only `AS_SIMD_MIXED_LANES` produced identical Wasm for **all 24 standalone applications**. Their measured cohort gain comes from other optimizer rules. Of seven additional hash, field-arithmetic and population-count kernels, three changed. A repeated-nibble lookup already handles four GF(16) doublings in the current profile. The earlier experiments above also measured its mixed schedule directly. [Paired module hashes](results/mix-attribution-modules.jsonl).

| Changed kernel at 64 KiB | V8 mixed schedule on/off | JavaScriptCore mixed schedule on/off |
|---|---:|---:|
| One SplitMix64 finalizer | 1.17× | 1.38× |
| Four finalizers | 1.94× | 1.51× |
| Four xorshift advances | 1.20× | 1.24× |

Both engines ran the same x64 Wasm on the Ryzen 7 7800X3D. Ratios combine the paired medians from two processes with reversed module arguments. [V8 forward](results/hub-mix-attribution-node-forward.jsonl), [V8 reverse](results/hub-mix-attribution-node-reverse.jsonl), [JavaScriptCore forward](results/hub-mix-attribution-bun-forward.jsonl), [JavaScriptCore reverse](results/hub-mix-attribution-bun-reverse.jsonl).

For four consecutive xorshift advances at 64 KiB on Ryzen, the mixed GP and
SIMD schedule reached 10,715 MiB/s from 8,920 with all SIMD on V8. On
JavaScriptCore it reached 5,522 from 4,449 MiB/s. The separate all-GP
comparison reached 4,728 MiB/s on V8 and 4,740 on JavaScriptCore. Run
`node corpora/alu-mix/check-attribution.mjs --mibps` to verify the input and
module hashes and print absolute rates alongside the paired ratios.

Run the following commands from the project root with dependencies installed. The first runner records both module hashes per program. Only the three differing binaries need timing. Under the host lock run `node corpora/alu-mix/run-attribution.mjs forward PATH_TO_TWITTER_JSON`. Repeat with `reverse` and with Bun.

```sh
npm run build:transform
mkdir -p build/corpora/mix-attribution
node corpora/alu-mix/attribution.mjs > build/corpora/mix-attribution/modules.jsonl
node corpora/alu-mix/check-attribution.mjs
```

### Running identical schedules on M4 Max and Ryzen

The default transform now uses mixed GP and SIMD iterations for eligible single-input word chains. For the three programs below, the portable build emits the exact mixed Wasm measured on both hosts. Each cell gives throughput relative to the schedule named in the column. All runs used 64 KiB and two fresh processes with reversed argument order. The M4 ran on battery with other applications active.

| Kernel | M4 V8 mixed / SIMD | M4 JSC mixed / SIMD | M4 V8 GP / mixed | M4 JSC GP / mixed | Ryzen V8 GP / mixed | Ryzen JSC GP / mixed |
|---|---:|---:|---:|---:|---:|---:|
| One SplitMix64 finalizer | 1.96× | 1.69× | 0.80× | 0.98× | 0.91× | 1.30× |
| Four finalizers | 1.98× | 1.59× | 1.05× | 1.49× | 0.78× | 1.38× |
| Four xorshift advances | 1.30× | 1.32× | 0.68× | 0.70× | 0.44× | 0.86× |

The ARM64 profile keeps the mixed schedule for one finalizer and for the shift chain. It selects all-GP for chains with eight or more 64-bit lane multiplies, as in four consecutive finalizers. The x64 V8 profile keeps the mixed schedule in all three cases. The x64 JSC profile uses all-GP for both multiply chains. In each case the rule schedules the unrolled main loop. These measurements concern throughput and instruction selection. [M4 V8 mixed](results/arm64-mix-attribution-node-forward.jsonl), [M4 JSC mixed](results/arm64-mix-attribution-bun-forward.jsonl), [M4 V8 all-GP](results/arm64-gp-attribution-node-forward.jsonl), [M4 JSC all-GP](results/arm64-gp-attribution-bun-forward.jsonl), [Ryzen V8 all-GP](results/hub-gp-attribution-node-forward.jsonl), [Ryzen JSC all-GP](results/hub-gp-attribution-bun-forward.jsonl).

After generating `modules.jsonl` as above, run `node corpora/alu-mix/build-arm.mjs`. It checks module identity across targets and compares memory writes and traps. Under the host lock, run `node corpora/alu-mix/run-attribution.mjs forward PATH_TO_TWITTER_JSON gp` to compare all-GP against mixed. Omit `gp` for mixed against vector-only. Repeat with reversed arguments and with Bun. The verifier checks every receipt against the rebuilt modules.

### Mixing two input streams

The salted finalizer combines two input vectors and runs the 64-bit
SplitMix avalanche independently on both lanes. The handwritten loop
alternates GP and SIMD arithmetic across four vectors. The source for
the automatic build uses ordinary SIMD throughout.

The ARM64 speed profiles recognize two-source XOR chains with two
64-bit multiplies and three lane shifts. V8 and Wago use the
`gp-loads` schedule, which loads the two words separately.
JavaScriptCore combines the two inputs in SIMD before extracting
the GP words. Set `AS_SIMD_MIXED_TWO_LOADS=0` to disable this selection
or set it to `1` to try mixed scheduling on other two-source chains.
With
`AS_SIMD_MIXED_WORD_MEMORY=both`, the `vector-loads` profile loads each
input vector once, extracts its two GP words, and packs the results
for a vector store. Both profiles retain the original ordered tail.
The build verifies both kinds of arithmetic in the mixed functions
and compares overlap, unaligned input, traps, and partial writes.

For the M4 Max capture at 1 MiB, rates are MiB/s per input span.
V8 prefers GP loads. JavaScriptCore gains from combining the inputs
in SIMD and writing GP results directly. Wago's two leading
schedules trade places across buffer sizes.

| Engine | Mixed schedule | Plain SIMD | Mixed | vs. unrolled SIMD | vs. all-GP bulk | vs. handwritten mix |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| V8 | GP loads | 10,330 | 21,396 | 1.91× | 1.34× | 1.31× |
| JavaScriptCore | SIMD input combination, GP stores | 11,108 | 16,486 | 1.51× | 1.03× | 1.11× |
| Wago | GP loads | 10,012 | 14,311 | 1.42× | 1.26× | 1.19× |

The ratios use direct pairs with each control, so the JavaScript
rates can vary by comparison. At 64 KiB V8 also reached 1.90×
unrolled SIMD and 1.35× all-GP. JavaScriptCore's advantage over
all-GP was 2–3% at both sizes. The machine ran on AC power
with background VM, desktop, and occasional compiler activity.
[Paired rates](results/arm64-mixed-two-source-inputs.jsonl),
[raw samples and host snapshots](results/arm64-mixed-two-source-inputs.tar.gz).

On M4 Max, TurboFan emitted both GP multiplication and NEON
multiply-accumulate instructions. These are static instruction sites
across the exported function and its tails. The vector-memory
schedule emitted four fewer `ldr` sites and two fewer `str` sites
than the GP-memory schedule.
[Native instruction counts and Wasm hashes](alu-mix/two-source-arm64-codegen.json).

| Schedule | `mul` | `umlal` | `ldr` | `str` |
| --- | ---: | ---: | ---: | ---: |
| Plain SIMD source | 8 | 8 | 14 | 10 |
| Handwritten mix | 20 | 12 | 27 | 19 |
| Automatic GP memory | 20 | 12 | 35 | 25 |
| Automatic vector memory | 20 | 12 | 31 | 23 |

```sh
npm run build:transform
sh corpora/alu-mix/build-two-source.sh arm64 v8
sh corpora/alu-mix/build-two-source.sh arm64 jsc
sh corpora/alu-mix/build-two-source.sh arm64 wago
runner=build/alu-mix/two-source-wago
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
AS_SIMD_STREAM_SWEEP_BYTES=65536 "$runner/wago" build/alu-mix/two-source/arm64/wago \
  build/twitter.min.json check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 mixed-two-source
```

Use `x64` for AMD64. The timing batch fixes the buffer base at a
64-byte boundary. It compares both automatic profiles directly with
plain SIMD and with the handwritten mix in both process orders.
Reports give input MiB/s and check the payload and module hashes,
Wago revision, buffer placement, and all expected pairs for each size.

```sh
receipts=build/alu-mix/two-source/results-arm64
atock -t bench -d 'as-simd: two-input mixed word chains' -e 4m -- \
  sh corpora/stream-cursors/measure-tiles.sh arm64 build/twitter.min.json \
    "$receipts" "$runner/wago" --mixed-two-source 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$receipts"
```

Use `node corpora/alu-mix/native-instructions.mjs` with the four V8
modules to regenerate the instruction counts.

#### M4 scheduling model

The LLVM 22.1.8 Apple M4 model ran 100 iterations of each captured
TurboFan hot loop with disjoint loads and stores. Each backedge covers
64 input bytes. The last column counts cycles in the first four
modeled iterations in which a GP multiply and a NEON multiply or
multiply-accumulate both issue.

| Schedule | Simulated cycles per 64 B | Resource throughput estimate, cycles per 64 B | Shared multiply issue cycles |
| --- | ---: | ---: | ---: |
| Plain SIMD source | 42.58 | 30.67 | 0 |
| Handwritten mix | 35.90 | 25.50 | 3 |
| Automatic GP memory | 26.35 | 25.50 | 8 |
| Automatic vector memory | 31.35 | 23.50 | 9 |
| Combine inputs in SIMD, vector stores | 29.38 | 19.83 | 12 |
| Combine inputs in SIMD, GP stores | 27.82 | 20.50 | 6 |

Combining the inputs before extraction halves the eight lane transfers
in the four-block Wasm loop. GP memory leads in total simulated cycles.
Combining the vector inputs and keeping vector stores leads in the
resource-only estimate. The timing table above gives physical throughput.
[Captured loops, Wasm hashes, and modeled results](alu-mix/two-source-arm64-model.json).
[LLVM model assumptions](https://llvm.org/docs/CommandGuide/llvm-mca.html).

```sh
for engine in v8 jsc wago; do
  sh corpora/alu-mix/build-two-source.sh arm64 "$engine" --inputs
done
LLVM_MCA=/opt/homebrew/opt/llvm/bin/llvm-mca \
  node corpora/alu-mix/model-two-source.mjs build/alu-mix/two-source/arm64/v8 \
    plain hand gp-loads vector-loads vector-inputs inputs-gp-store
```

Use `--mixed-two-source-inputs` in the timing command above to include
the prepared-input variants. The capture also pairs the candidates with
the previous vector-load and GP-load schedules and compares both store
choices with the same prepared inputs. This mode adds unrolled SIMD
and all-GP bulk-loop controls with the same arithmetic and unroll widths.
The build verifies that each ARM64 automatic profile emits the
corresponding measured module.

### Batch hash finalization on JavaScriptCore

For single-input loops with two 64-bit lane multiplications, the x64 JavaScriptCore profile now uses GP words throughout the unrolled loop. The ordinary SIMD sources apply the avalanche step from MurmurHash3 or XXH64 to independent 64-bit inputs. The handwritten version unrolls four blocks and computes both 64-bit words per block. [SIMD source](alu-mix/finalizers.ts), [handwritten GP](alu-mix/hand-finalizers.ts).

| 64 KiB, Ryzen 7 7800X3D, JavaScriptCore | Automatic vs plain SIMD | Automatic vs previous mixed schedule | Automatic vs handwritten GP |
|---|---:|---:|---:|
| MurmurHash3 finalization | 1.89× | 1.31× | 1.03× |
| XXH64 finalization | 1.88× | 1.31× | 1.03× |

Each ratio combines paired medians from two processes with the module arguments reversed. Run `sh corpora/alu-mix/build-finalizers.sh` to build all four modules and check the results against a BigInt oracle. To repeat the measurements, use `bun corpora/applications/run.mjs` under the timing lock with the modules, the Twitter payload, and `65536 134217728`. The `AS_SIMD_JSC_MUL_PAIR=0` setting restores the previous x64 JavaScriptCore schedule. [Plain SIMD](results/hub-finalizers-bun-plain-forward.jsonl), [mixed schedule](results/hub-finalizers-bun-mixed-forward.jsonl), [handwritten](results/hub-finalizers-bun-hand-forward.jsonl).

### Complete XXH64 hashing

The AssemblyScript port processes four independent accumulators per 32-byte stripe, merges them, consumes the tail and returns the standard seeded XXH64 digest. With two 128-bit accumulator pairs, its input program uses ordinary AssemblyScript SIMD. The default transform recognizes paired 64-bit multiply, rotate and add operations whose state carries into the next loop iteration. It holds those words in separate GP registers through the loop and restores observable vector locals on exit. The recognition is independent of the multiplier constants and hash function name. [Source](xxhash64/hash.ts), [xxHash algorithm specification](https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md).

| 64 KiB, Ryzen 7 7800X3D | V8 vs pure SIMD | JavaScriptCore vs pure SIMD |
|---|---:|---:|
| Handwritten half SIMD, half GP | 1.39× | 1.21× |
| Handwritten all GP | 2.05× | 2.69× |
| Ordinary SIMD with x64 transform | 2.06× | 2.69× |

Against the handwritten GP endpoint directly, the automatic build measured **1.001× on V8 and 0.999× on JavaScriptCore**. Disabling only `AS_SIMD_WORD_RECURRENCES` returned the x64 build to approximately plain-SIMD throughput. TurboFan's disassembly of the complete hash contains 48 static `vpmuludq` sites in the SIMD version, 24 in the mixed version and zero in both all-GP versions. These counts include repeated loop bodies. [V8 vs SIMD](results/hub-recurrence-node-simd-forward.jsonl), [JavaScriptCore vs SIMD](results/hub-recurrence-bun-simd-forward.jsonl), [V8 vs GP](results/hub-recurrence-node-gp-forward.jsonl), [JavaScriptCore vs GP](results/hub-recurrence-bun-gp-forward.jsonl), [instruction counts](results/hub-xxh64-code.json).

At **256 bytes**, the automatic build delivered **1.43×** plain SIMD throughput on V8 and **1.59×** on JavaScriptCore. At **1 MiB** it reached **2.07× and 2.69×**. A single 32-byte stripe measured 1.01× and 1.18×. For V8 that single-stripe result varied from 0.97× to 1.06× between the two process orders. A 16-byte input bypasses the accumulator loop entirely. Short sizes use 8 MiB per measurement round and larger sizes use 128 MiB. [V8 256 bytes](results/hub-xxhsize-node-256-forward.jsonl), [JavaScriptCore 256 bytes](results/hub-xxhsize-bun-256-forward.jsonl), [V8 1 MiB](results/hub-xxhsize-node-1048576-forward.jsonl), [JavaScriptCore 1 MiB](results/hub-xxhsize-bun-1048576-forward.jsonl).

On an Apple M4 Max, enabling the accumulator rule on the default transform delivered **3.19× on V8 and 4.30× on JavaScriptCore** at 64 KiB. At 256 bytes it delivered **1.41× and 1.94×**. Against handwritten GP at 64 KiB, the automatic build measured 1.006× and 0.998× respectively. At 256 bytes it measured 1.017× and 0.955×. Each ratio combines both process orders. The M4 measurements ran on battery with other applications active. For this program the default, explicit ARM64 and explicit x64 builds produce identical Wasm. [M4 V8](results/arm64-xxh64-node-65536-portable-disabled-forward.jsonl), [M4 JavaScriptCore](results/arm64-xxh64-bun-65536-portable-disabled-forward.jsonl).

Run `npm run build:transform && sh corpora/xxhash64/build.sh` to build the variants and verify every digest against an aggregate from the native xxHash library. The check covers 1,194 length, alignment and seed combinations per module. On a machine with libxxhash installed, `python3 corpora/xxhash64/oracle.py` independently regenerates the expected digest. To time the complete hash under the host lock, run the paired command below, reverse the modules for a second process, and repeat with Bun.

```sh
node corpora/applications/run.mjs build/corpora/xxhash64/bench-simd.wasm build/corpora/xxhash64/bench-auto.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json 65536 134217728
```

With the x64 Wago profile, the automatic loop now groups two XXH64 stripes at a time. Full 64 KiB hashes reached 16,847 MiB/s against 10,448 MiB/s plain SIMD and 12,642 MiB/s with the previous transform. [Complete hash sizes, Wago timings and reproduction](xxhash64/stripe).

The same GP lowering applies to loops with one to four vector states. On M4 Max, the stereo and multichannel sample-tag fixtures reached 2.35–4.52× plain SIMD across V8, JavaScriptCore, and Wago, within 2.4% of handwritten GP at 65,520 bytes. [Sample-tag sources and results](xxhash64/stripe#automatic-lowering-for-one-to-four-vector-states).

### ChaCha20 block function

Two complementary shifts of the same vector followed by OR or XOR can rotate each integer lane. When the rotation is byte-aligned, the x64 JavaScriptCore profile emits a fixed byte shuffle. The ChaCha20 block function uses this for its 8- and 16-bit rotations and keeps shifts for its 7- and 12-bit rotations. The build checks 4,096 blocks from each variant against OpenSSL and tests overlapping and unaligned spans. [Source](chacha20/index.ts), [OpenSSL check](chacha20/check.mjs).

At 64 KiB on the Ryzen 7 7800X3D, the generated shuffle implementation reached **1.20× plain SIMD on JavaScriptCore**, **1.19× with the rule disabled**, and **1.00× handwritten shuffles**. The same rewrite reached **0.95× plain SIMD on V8**, so the x64 V8 profile preserves the shifts. Both process orders agreed. [JavaScriptCore vs plain](results/hub-chacha20-bun-plain-forward.jsonl), [JSC vs handwritten](results/hub-chacha20-bun-hand-forward.jsonl), [V8 vs plain](results/hub-chacha20-node-plain-forward.jsonl).

Run `sh corpora/chacha20/build.sh` after building the transform. The script checks that the default x64 profiles emit the measured binaries. To reproduce under the host lock, pass `build/corpora/chacha20/plain.wasm`, `build/corpora/chacha20/auto.wasm`, the Twitter payload, and `65536 33554432` to `corpora/applications/run.mjs` with Node or Bun. Repeat with the Wasm arguments reversed.

For the SIMD-free experiment, run `sh corpora/chacha20/swar-build.sh` after the normal build. It compares nested expression fusion with and without assignment fusion. The latter follows the original inferred aliases for the four working vectors, then keeps complementary shifts on the same packed intermediate. Both builds passed the independent OpenSSL check on 4,096 blocks. At 64 KiB on M4/V8, assignment fusion delivered **1.14×** the expression-only build and **1.68×** the default SIMD-free transform. It reached 0.014× plain native SIMD. Both processes ran on AC power. [SWAR baseline](results/arm64-chacha20-assignments-node-swar-forward.jsonl), [expression-only baseline](results/arm64-chacha20-assignments-node-swar-values-forward.jsonl). Run `sh corpora/chacha20/swar-measure.sh build/corpora/chacha20` under the host benchmark lock for the paired M4/V8 comparison.

Adding private result-slot reuse improved the 64 KiB SIMD-free ChaCha20 build by another **2.31× on M4/V8** in the two process orders. It also passed the 4,096-block OpenSSL check. Pass `reuse` as the second argument to the measurement script to reproduce this comparison. [Forward](results/arm64-chacha20-reuse-node-forward.jsonl), [reverse](results/arm64-chacha20-reuse-node-reverse.jsonl).

The two-word local experiment raised M4 ChaCha20 throughput from **18.02 to 22.20 MiB/s in V8** and **22.28 to 28.84 MiB/s in JavaScriptCore** over slot reuse. The 24-program SIMD-free cohort reached **1.045× in V8 and 1.030× in JavaScriptCore** in the geometric mean, with the largest gain on packed byte swap (2.20× and 1.66×). All 24 outputs matched the native SIMD build on tails, unaligned inputs and overlap cases. The M4 was on AC power and running background desktop and VM work. [ChaCha20 V8](results/arm64-word-locals-chacha20-node-forward.jsonl), [ChaCha20 JavaScriptCore](results/arm64-word-locals-chacha20-bun-forward.jsonl), [cohort V8](results/arm64-word-locals-cohort-node-forward.jsonl), [cohort JavaScriptCore](results/arm64-word-locals-cohort-bun-forward.jsonl).

The ChaCha20 build emits `swar-reuse.wasm` and `swar-locals.wasm`. To reproduce the cohort comparison, compile the same source twice with the settings below and repeat with `AS_SIMD_WORD_LOCALS=0` and a second output path. In the applications runner, use the Twitter payload with `65536 4194304` for ChaCha20 or `65536 16777216` for the cohort. Reverse the module arguments in a new process under the host timing lock.

```sh
AS_SIMD_TARGET=x64 AS_SIMD_WORD_VALUES=1 AS_SIMD_WORD_SHUFFLE_VALUES=1 \
  AS_SIMD_WORD_ASSIGNMENTS=1 AS_SIMD_WORD_REUSE_RESULTS=1 AS_SIMD_WORD_LOCALS=1 \
  node_modules/.bin/asc corpora/applications/index.ts --config none --disable simd -O3 \
  --transform ./transform -o build/cohort-locals.wasm
```

### Localizing overwritten scratch words

The late SIMD-free pass moves overwritten high words from Wasm globals to locals. On the same 24 applications, the paired geometric mean versus the matched inlining control was **1.036× V8 and 0.994× JavaScriptCore on Hub**, and **1.089× V8 and 0.999× JavaScriptCore on M4**. The M4 batch had background VM and desktop activity. Its packed byte swap reached 0.72× in V8 in both process orders, and Hub PCM mixing reached 0.88× in JavaScriptCore. The pass remains opt-in. [Hub V8](results/hub-scratch-cohort-node-forward.jsonl), [Hub JavaScriptCore](results/hub-scratch-cohort-bun-forward.jsonl), [M4 V8](results/arm64-scratch-cohort-node-forward.jsonl), [M4 JavaScriptCore](results/arm64-scratch-cohort-bun-forward.jsonl).

Rebuild the two candidate modules with the cohort command above. Add `--exportRuntime` and `AS_SIMD_WORD_LOCAL_SCOPES=1`. Set `AS_SIMD_WORD_SCRATCH=expose` for the matched control and `AS_SIMD_WORD_SCRATCH=1` for the rewrite. Verify both modules with `corpora/check.mjs` against the native module, then time them with `corpora/applications/run.mjs`, the Twitter payload, and `65536 16777216`. Reverse the module order in a fresh process under the host benchmark lock. [BLAKE3 scratch results](blake3/README.md#keeping-overwritten-scratch-values-in-locals).

### The packed-arithmetic profile across 24 programs

The table compares the SIMD-free arithmetic profile with the default fallback and with plain AssemblyScript compiled with SIMD. These runs set `AS_SIMD_WORD_IMMEDIATE_OFFSETS=0` to isolate the arithmetic profile from the subsequent offset rewrite. Each entry is the geometric mean of paired throughput ratios from both process orders at 64 KiB. The M4 ran on battery with background activity.

| Host and runtime | Arithmetic / default fallback | Arithmetic / plain SIMD |
| --- | ---: | ---: |
| Ryzen V8 | 1.059× | 0.200× |
| Ryzen JavaScriptCore | 1.026× | 0.195× |
| M4 Max V8 | 1.185× | 0.234× |
| M4 Max JavaScriptCore | 1.105× | 0.233× |

[Ryzen V8 vs fallback](results/hub-offset-cohort-default-node-forward.jsonl), [Ryzen JavaScriptCore vs fallback](results/hub-offset-cohort-default-bun-forward.jsonl), [M4 V8 vs fallback](results/arm64-offset-cohort-default-node-forward.jsonl), [M4 JavaScriptCore vs fallback](results/arm64-offset-cohort-default-bun-forward.jsonl). [Ryzen V8 vs native](results/hub-offset-cohort-native-node-forward.jsonl), [Ryzen JavaScriptCore vs native](results/hub-offset-cohort-native-bun-forward.jsonl), [M4 V8 vs native](results/arm64-offset-cohort-native-node-forward.jsonl), [M4 JavaScriptCore vs native](results/arm64-offset-cohort-native-bun-forward.jsonl).

Build the modules and run the correctness checks with `sh corpora/applications/word-profiles.sh build x64` on AMD64, or substitute `arm64` for the ARM64 build. Under the host timing lock, run `sh corpora/applications/word-profiles.sh measure x64 hub build/twitter.min.json`. The `default` and `native` comparisons reproduce the table and the other comparisons isolate packed-word changes.

`AS_SIMD_WORD_IMMEDIATE_OFFSETS=1` uses Wasm memory immediates for both halves of supported vector accesses. For private-memory stores, the high half is written first so an out-of-bounds vector leaves the destination intact. Horizontal morphology gained 17% on Hub V8 and 28% on Hub JavaScriptCore in the longer rerun. The M4 measurements showed gains of 18% and 15%, respectively, with both module orders agreeing on this kernel. The full 24-program geometric mean on Hub moved about 1% in both engines. The x64 JavaScriptCore arithmetic preset enables the offset rewrite. [Hub V8 rerun](results/hub-word-recheck-offset-node-forward.jsonl), [Hub JavaScriptCore rerun](results/hub-word-recheck-offset-bun-forward.jsonl), [M4 V8](results/arm64-offset-cohort-offset-node-forward.jsonl), [M4 JavaScriptCore](results/arm64-offset-cohort-offset-bun-forward.jsonl).

`AS_SIMD_WORD_SATURATING_ADDS=1` computes unsigned byte and halfword saturation from the carry out of each lane's top bit. In the same Hub rerun, unsigned luma brightening reached 1.17× on V8 and 1.29× on JavaScriptCore. Each kernel gain held in both module orders. The whole cohort stayed within 1.1% of the control in the geometric mean. To reproduce the longer rerun, pass an output directory and `16777216` as the final two arguments to the measurement script. [Hub V8](results/hub-word-recheck-saturation-node-forward.jsonl), [Hub JavaScriptCore](results/hub-word-recheck-saturation-bun-forward.jsonl).

The x64 packed arithmetic profile also lowers signed byte and halfword saturation. Signed byte subtraction reached 1.57× on V8, 1.67× on JavaScriptCore, and 1.46× on Wago against the previous fallback. [PCM inputs, absolute throughput, and reproduction](saturating-mix/packed).

### Population counts in bitmap words

The scalar SWAR transform recognizes the 32- and 64-bit software population count that combines 2-, 4-, and 8-bit groups and multiplies by repeated ones to sum the bytes. It emits Wasm `popcnt` and preserves intermediate assignments when later code observes them. For native SIMD source, the x64 transform recognizes the sum of per-byte bit counts within each 64-bit lane. It keeps both words in GP registers for the final stores. The benchmark computes a count per 64-bit bitmap word for indexing, intersection, or Hamming distance. [SWAR source](word-popcount/index.ts), [SIMD source](word-popcount/simd.ts), [handwritten GP](word-popcount/hand-lanes.ts).

| 64 KiB on Ryzen 7 7800X3D | SWAR source vs plain SWAR, V8 / JSC | SIMD source vs plain SIMD, V8 / JSC | SIMD source vs handwritten GP, V8 / JSC |
|---|---:|---:|---:|
| Cardinality | 3.13× / 1.79× | 1.73× / 2.14× | 0.79× / 0.84× |
| Intersection | 2.41× / 1.79× | 1.67× / 2.00× | 1.10× / 1.00× |
| Hamming distance | 2.41× / 1.93× | 1.66× / 1.98× | 1.10× / 1.00× |

For the scalar source, the generated version measured 1.00× explicit handwritten `popcnt` on V8 and 1.00–1.06× on JavaScriptCore. For the SIMD source, writing separate GP results gained 10–18% over rebuilding a vector for the store. The Ryzen ran V8 and JavaScriptCore on identical Wasm binaries. [SWAR V8](results/hub-wordbits-node-plain-forward.jsonl), [SWAR JSC](results/hub-wordbits-bun-plain-forward.jsonl), [SIMD V8](results/hub-splitbits-node-simd-forward.jsonl), [SIMD JSC](results/hub-splitbits-bun-simd-forward.jsonl), [V8 handwritten](results/hub-splitbits-node-hand-lanes-forward.jsonl), [JSC handwritten](results/hub-splitbits-bun-hand-lanes-forward.jsonl).

On an M4 Max the identical GP store version fell to **0.66–0.67×** plain SIMD on V8 and **0.69–0.82×** on JavaScriptCore. The ARM64 profile keeps the native vector population counts, and the build requires identical output to plain SIMD for these programs. The M4 ran on battery with background activity. Each reported ratio combines the paired medians from two processes with opposite module order. [M4 V8 forward](results/arm64-splitbits-node-simd-forward.jsonl), [reversed](results/arm64-splitbits-node-simd-reverse.jsonl), [M4 JSC forward](results/arm64-splitbits-bun-simd-forward.jsonl), [reversed](results/arm64-splitbits-bun-simd-reverse.jsonl).

Run `npm run build:transform && sh corpora/word-popcount/build.sh` to rebuild and verify the programs. Under the host timing lock, run `node corpora/applications/run.mjs build/corpora/word-popcount/simd.wasm build/corpora/word-popcount/split.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json 65536 134217728`, reverse the two modules, and repeat with Bun. For the SWAR comparison choose `plain.wasm` and `auto.wasm`.

The [direct GP load experiment](word-popcount) compares the same three
bitmap kernels with native SIMD, the existing schedule, and handwritten GP.

### Relative input addresses in multi-input buffer loops

Six SIMD kernels cover PCM mixing and residuals, luma blending, horizontal maximum filtering, bitmap difference and RAID parity. The portable transform normally advances the input and output pointers separately. With `AS_SIMD_COMPACT_CURSOR=1`, it computes each input's offset from the destination once, advances the destination each iteration, and exits when it reaches the end pointer. The transform keeps the original load and store order and handles address wrap, overlapping buffers, memory traps and pointers used after the loop.

On the Ryzen 7 7800X3D at 64 KiB, the following ratios are geometric means across the six kernels. Each kernel combines nine paired rounds from each of two fresh processes with reversed arguments.

| Candidate and baseline | V8 | JavaScriptCore |
|---|---:|---:|
| Bottom-tested counter / original portable loop | 0.995× | 0.987× |
| Handwritten separate cursors / original portable loop | 1.036× | 1.050× |
| Handwritten relative cursors / original portable loop | 1.055× | 1.180× |
| Generated relative cursors / original portable loop | 1.048× | 1.212× |
| Generated relative cursors / handwritten relative cursors | 0.980× | 1.003× |
| Generated relative cursors / handwritten four-vector loop | 0.885× | 0.900× |
| Generated four-vector cursors / existing x64 unroll | 0.949× | 0.968× |

At 64 bytes the generated compact cursor measured 1.025× and 1.013× the original portable loop on V8 and JavaScriptCore. At 1 KiB it reached 1.041× and 1.138×, and at 1 MiB it reached 1.027× and 1.200×. The four-vector experiment can be enabled with `AS_SIMD_TARGET=x64 AS_SIMD_GROUP_CURSOR=1`. The compact cursor produced identical portable Wasm with the rule enabled and disabled on the pinned Canada, CITM, Twitter and installed utf-as builds. [64 KiB on V8](results/hub-endptr-node-off-forward.jsonl), [64 KiB on JavaScriptCore](results/hub-endptr-bun-off-forward.jsonl), [four-vector comparison](results/hub-groupcursor-node-x64-forward.jsonl).

Build with `npm run build:transform && sh corpora/compact-backedge/build.sh`. Under the host timing lock run `sh corpora/compact-backedge/compare.sh node PATH_TO_TWITTER_JSON off auto` for both argument orders. Use `bun` to run JavaScriptCore. Build modes are `off` (portable), `on` (bottom-tested counter), `separate` and `relative` (handwritten single-vector loops), `auto` (generated compact cursor), `hand` (handwritten four-vector), `x64` and `group` (existing and experimental four-vector transforms). The runner writes JSONL under `build/corpora/compact-backedge/`.

On the M4 Max, the generated compact cursor reached **1.106×** the existing portable loop on JavaScriptCore and **0.995×** on V8 across the six kernels. Against the handwritten four-vector implementation, those ratios were **0.869×** and **1.343×** respectively. The ARM64 JavaScriptCore profile now selects the compact cursor automatically. Set `AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=jsc` for this profile, or `AS_SIMD_COMPACT_CURSOR=0` to restore the separate counters. The build verifies the profile emits the same binary used in these comparisons. Measurements ran on a shared host under the local power-saving policy. [M4 JavaScriptCore](results/arm64-endptr-bun-off-forward.jsonl), [reverse order](results/arm64-endptr-bun-off-reverse.jsonl), [M4 V8](results/arm64-endptr-node-off-forward.jsonl).

### Batched comparison counts in utf-as

The default transform recognizes a 16-byte window loop that increments two independent counters with `popcnt(i8x16.bitmask(comparison))`. It keeps four byte-vector accumulators per comparison, processes 128 vectors per batch, then widens and sums each counter separately. A byte lane can accumulate at most 128 matches. The original loop handles the remainder, and scalar code can read both totals afterward. A predicate that reads either running total keeps the original schedule. The installed transform takes ordinary AssemblyScript SIMD source with no annotations.

The benchmark compiles `utf16_length_from_utf8` directly from the pinned utf-as checkout. It computes the number of UTF-16 code units required for a UTF-8 buffer. The four handwritten alternatives combine signed contributions into one total, using either comparisons or a nibble lookup and either one or four independent accumulators. On Ryzen, four independent comparison accumulators were faster than the lookup on multilingual input under both engines. Two and eight generated streams were both slower than four. Rebuild with `AS_SIMD_BATCH_COUNTS=0` to disable batching, or select the unroll width with `AS_SIMD_BATCH_WIDTH=2|4|8`. [AssemblyScript implementations](utf-length/packed/count.ts), [V8 width comparison](results/hub-countwidth-node-width8-forward.jsonl), [JavaScriptCore width comparison](results/hub-countwidth-bun-width8-forward.jsonl).

| UTF-16 length from UTF-8, Ryzen 7 7800X3D | Default / plain SIMD, V8 | Default / plain SIMD, JavaScriptCore |
|---|---:|---:|
| ASCII text | 1.002× | 0.999× |
| Multilingual BMP text | 2.662× | 2.415× |
| Mixed text with supplementary characters | 2.578× | 2.400× |
| Complete Canada JSON payload | 0.984× | 1.017× |
| Complete CITM JSON payload | 2.667× | 2.331× |
| Complete Twitter JSON payload | 2.498× | 2.175× |

Relative to the handwritten four-stream comparison, the default achieved 2.91× and 2.79× on the two multilingual inputs in V8 and 0.91× and 0.92× in JavaScriptCore. The existing ASCII prefix scan handles fully ASCII text. On the M4 Max, comparing the default directly with batching disabled gave 4.36× and 4.69× on the multilingual inputs under V8 and 4.51× and 4.88× under JavaScriptCore. Ratios combine both argument orders and use 15 paired rounds per process. [Ryzen V8 vs plain SIMD](results/hub-utfbatch-node-plain-forward.jsonl), [Ryzen JavaScriptCore vs handwritten](results/hub-utfbatch-bun-compare4-forward.jsonl), [M4 V8 rule comparison](results/arm64-batchcount-node-portable-off-forward.jsonl), [M4 JavaScriptCore rule comparison](results/arm64-batchcount-bun-portable-off-forward.jsonl), [Twitter, Canada and CITM on V8](results/hub-utfpayload-node-forward.jsonl), [on JavaScriptCore](results/hub-utfpayload-bun-forward.jsonl).

Run `npm run build:transform && sh corpora/utf-length/packed/build.sh`. The build checks lengths against a byte oracle on 3,870 inputs, including all 256 repeated byte values and lengths around each batch boundary. It checks live vectors, both scalar counters, dependent predicates and traps in a separate fixture. Under the host timing lock, run `sh corpora/utf-length/packed/measure.sh build/corpora/packed-length corpora/utf-length/run.mjs hub plain`. Use `arm64` as the host label on the M4. To time the real files, set `UTF_LENGTH_PAYLOADS=../json-as/assembly/__benches__/payloads` and select the `payloads` suite. The files are inputs to the length function. The three complete json-as parser/serializer modules and the installed utf-as transcoders emitted identical portable Wasm with batching enabled and disabled.

Against plain SIMD directly, the portable build on M4 Max measured **4.36× and 4.63×** for BMP and supplementary text under V8, and **4.49× and 4.89×** under JavaScriptCore. The ASCII input measured 0.999× and 0.990×. Against the handwritten four-stream comparison it measured 1.46× and 1.57× on V8 and 0.91× and 0.99× on JavaScriptCore. The M4 was connected to AC power under the shared host's power-saving policy. [M4 V8 vs plain SIMD](results/arm64-utfbatch-node-plain-forward.jsonl), [M4 JavaScriptCore vs plain SIMD](results/arm64-utfbatch-bun-plain-forward.jsonl), [M4 JavaScriptCore vs handwritten](results/arm64-utfbatch-bun-compare4-forward.jsonl).

### Endian conversion from SIMD and scalar SWAR

The three programs convert 16-bit PCM samples, 32-bit raster values and 64-bit words. The SIMD source expresses each conversion with shifts and OR. The transform tracks which input byte supplies each output byte through successive lane rotations. On this corpus its portable output is byte-identical to passing the handwritten single-shuffle implementations through the same transform. The x64 V8 profile keeps the existing shift pair for an isolated 16-bit swap, where forcing a shuffle measured 0.95× the prior schedule. [SIMD and handwritten sources](endian/index.ts), [V8 comparison](results/hub-endian-node-old-forward.jsonl).

When the input is an ordinary scalar SWAR loop, the optimizer proves its byte mapping, checks that the memory spans fit, and processes four vectors at a time. For a forward overlap closer than one vector it uses the original loop. Out-of-bounds spans also run the original loop, preserving each store completed before a trap. If the loop ends exactly on a vector boundary, the transform can recover live scalar temporaries from the last loaded vector. The same proof works for AssemblyScript's built-in `bswap`. [Scalar SWAR](endian/swar.ts), [built-in byte swap](endian/intrinsic.ts), [overlap, trap and byte-oracle checks](endian/check.mjs).

| 64 KiB on Ryzen 7 7800X3D | Automatic SIMD / plain SIMD, V8 | JavaScriptCore | Automatic SWAR / plain SWAR, V8 | JavaScriptCore |
|---|---:|---:|---:|---:|
| 16-bit PCM | 1.20× | 2.12× | 11.04× | 14.95× |
| 32-bit raster | 1.24× | 3.38× | 5.83× | 8.79× |
| 64-bit words | 1.55× | 4.60× | 4.33× | 6.30× |

The optimized scalar source reached 1.00–1.01× the optimized SIMD source in V8 and 1.04–1.08× in JavaScriptCore. Compared with the single-vector handwritten SIMD version compiled without a transform, it reached 1.16–1.28× and 1.69–1.75×. At 16 bytes, processing the final vector directly gained 9–34% over reserving a scalar tail; at 64 KiB the two tail strategies were within 1%. Each result combines nine paired rounds in each of two fresh processes, reversing the module order. [SIMD on V8](results/hub-endian-node-plain-forward.jsonl), [SIMD on JavaScriptCore](results/hub-endian-bun-plain-forward.jsonl), [SWAR on V8](results/hub-permfinal-node-swar-forward.jsonl), [SWAR on JavaScriptCore](results/hub-permfinal-bun-swar-forward.jsonl), [16-byte V8 comparison](results/hub-permtail-node-16-forward.jsonl).

Build with `npm run build:transform && sh corpora/endian/build.sh`. Under the timing lock run `sh corpora/endian/measure.sh build/corpora/endian corpora/applications/run.mjs PATH_TO_TWITTER_JSON hub simd`. Select `final` for the production scalar comparison, `swar` for the single-vector experiment or `group` for four-way unrolling. `sh corpora/endian/sizes.sh` takes the same first four arguments and an optional `tail` argument for the size comparisons. Set `AS_SIMD_ROTATE_CHAINS=0` or `AS_SIMD_WORD_PERMUTATIONS=0` to disable the respective rules. All measurements used private memory.

### Packing GP words in the installed utf-as transcoders

The UTF SWAR implementations widen ASCII bytes into 16-bit code units and select even bytes from UTF-16 words. When two adjacent stores have those byte mappings, the transform can construct a SIMD vector from the original GP words and extract the two results. Both original stores retain their widths and order. A fault on the second store therefore leaves the first store visible. The rule proves the mapping from shifts, masks and unions and requires both input words to remain available across the stores. [Transform](../transform/src/word-packing.ts), [handwritten schedules](utf-as/word-packing/paired.ts), [byte, alias and trap checks](utf-as/word-packing/check.mjs).

The following ratios compare the installed SWAR entry points with the transform against the same installed SWAR functions compiled directly by asc. Each operation reads and writes the complete document. The runner checks every output byte against the host UTF encoders before timing. The JSON files serve as text input. [V8 SWAR baseline](results/hub-docwordutf-node-installed-swar-forward.jsonl), [JavaScriptCore SWAR baseline](results/hub-docwordutf-bun-installed-swar-forward.jsonl).

| Ryzen 7 7800X3D | V8 decode / encode | JavaScriptCore decode / encode |
|---|---:|---:|
| Canada | 1.72× / 1.60× | 1.91× / 1.61× |
| CITM | 1.68× / 1.58× | 1.88× / 1.60× |
| Twitter | 1.14× / 1.26× | 1.17× / 1.26× |

Compared with the handwritten packing schedule on long ASCII and multilingual text, the automatic installed build was within 2% across both directions and engines. The dedicated utf-as SIMD entry points still had higher throughput on the three complete documents. The optimized SWAR path reached 0.38–0.54× those SIMD functions on V8 and 0.33–0.52× on JavaScriptCore. On a single 45-byte ASCII sentence, the optimized SWAR decoder reached 1.38× the dedicated SIMD decoder on V8 and 1.23× on JavaScriptCore. [Handwritten comparison](results/hub-libwordutf-node-pair-forward.jsonl), [SIMD on complete files](results/hub-docwordutf-node-native-forward.jsonl), [short V8 comparisons](results/hub-sizeutf-node-1-native-forward.jsonl), [short JavaScriptCore comparisons](results/hub-sizeutf-bun-1-native-forward.jsonl).

Applying the complete transform to the dedicated SIMD source directly gave the following separate comparison. In document order (Canada, CITM, Twitter), the V8 encoder reached 2.53×, 1.25× and 1.18× plain SIMD. The V8 decoder reached 0.99×, 0.99× and 1.11×. JavaScriptCore encode ratios were 1.73×, 1.01× and 1.00×, with decode ratios of 1.21×, 1.16× and 1.08×. [Same-source V8](results/hub-docsimdutf-node-native-forward.jsonl), [same-source JavaScriptCore](results/hub-docsimdutf-bun-native-forward.jsonl).

A separate handwritten decoder experiment checks 64 ASCII bytes before loading and widening eight groups of eight bytes. On Canada, using SIMD for the whole check reached 0.894× the existing optimized decoder on V8 and 0.905× on JavaScriptCore. Moving half of the check to GP registers gave 0.799× and 0.840×, and moving the whole check to GP registers gave 0.747× and 0.795×. The dedicated decoder already loads the four input vectors to write the output. The extra reads in the experiment provide one possible explanation. On Twitter, all three alternatives were within 2% of the existing decoder. [Implementation](utf-as/decode-prefix/index.ts), [mixed V8](results/hub-decodeload-node-1-forward.jsonl), [mixed JavaScriptCore](results/hub-decodeload-bun-1-forward.jsonl).

Run `npm run build:transform && node corpora/utf-as/word-packing/build.mjs && sh corpora/utf-as/decode-prefix/build.sh` from the repository root with the pinned utf-as sibling. Under the host lock, run `sh corpora/utf-as/word-packing/measure.sh build/corpora/utf-word-packing corpora/utf-as/run.mjs hub installed`. The `swar` suite uses plain SWAR as the baseline. For the complete files, set `UTF_BENCH_PAYLOADS=../json-as/assembly/__benches__/payloads` and select `payloads` or `simd`. The decode-prefix measurement script uses the same directory, runner and host arguments and the payload environment variable. Each stored ratio combines the paired medians from two processes with module order reversed.

The Ryzen V8 native listing shows three vector OR instructions and one vector movemask for the all-SIMD decoder prefix. The mixed prefix includes three GP OR instructions, a GP test, one vector OR and one movemask. Both perform eight widening loads. This confirms that the JIT used both register classes in the slower mixed variant. The listing contains no cycle-level issue measurements. [Native instructions](results/hub-endian-decode-code.json).

On the same CPU, selecting an in-range byte swizzle for 32- and 64-bit endian reversal improved the two SIMD streams by 11% and 12% on V8 against a fixed shuffle. The 16-bit case lost 19%, so it keeps its existing lowering. The explicit x64 V8 profile makes this choice for both standard SIMD and recognized SWAR permutations. The separately compiled packedByteSwap corpus application reached 1.05× the previous x64 V8 optimizer on the Canada input and 1.00× on the standard Twitter input. Reproduce with the endian build and its measurement script in codegen and application modes. [V8 stream timings](results/hub-permcode-node-auto-forward.jsonl), [V8 application timings](results/hub-appswizzle-node-app-fixed-forward.jsonl), [native instructions](results/hub-word-swizzle-code.json).

On the M4 Max, the scalar-source 16-, 32- and 64-bit endian streams reached 10.82×, 7.04× and 4.69× plain SWAR in V8. JavaScriptCore measured 16.37×, 10.10× and 7.25×. Across both engines all six were within 1.1% of the optimized SIMD implementation. [V8 scalar baseline](results/arm64-permfinal-node-swar-forward.jsonl), [JavaScriptCore scalar baseline](results/arm64-permfinal-bun-swar-forward.jsonl).

The default transform enables GP word packing on both tested architectures. On the M4 Max, enabling this rule alone gave 1.73× / 1.33× for ASCII decode / encode in V8 and 1.77× / 1.84× in JavaScriptCore. On multilingual text those ratios were 1.02× / 1.03× and 1.02× / 0.98×. The generated implementation was within 3.4% of the handwritten version on all eight comparisons. [M4 V8](results/arm64-libwordutf-node-installed-0-forward.jsonl), [M4 JavaScriptCore](results/arm64-libwordutf-bun-installed-0-forward.jsonl).

### Scheduling loops after helper inlining

The record-equality program counts identical 16-byte records using 8-, 16-, 32- or 64-bit integer comparisons. A fifth loop counts groups of valid UTF-16 surrogate tags. Inlining a helper with a constant selector can leave a value-carrying branch in the compiler IR. The portable and x64 transforms retry functions with packed loads and unscheduled loops on a temporary copy. Converting locals to SSA lets constant propagation remove unreachable arms. A successful retry groups independent iterations and recognizes when a full comparison mask tests all 128 bits. The four record comparisons then share one Wasm function. The surrogate-tag classifier retains its own function. [AssemblyScript source](vector-equality/index.ts), [overlap and trap checks](vector-equality/live.mjs).

At 64 KiB on the Ryzen 7 7800X3D, the x64 output delivered **1.26–1.66×** the previous optimizer on V8 and **1.18–1.24×** on JavaScriptCore. Each of the five results was within **1%** of handwritten throughput on both engines. Here the previous optimizer and plain ASC produced identical Wasm. The build also checks that the normal x64 transform emits the measured candidate byte for byte. Replacing the equality expression alone left V8 results between 0.94× and 1.12× the previous optimizer and JavaScriptCore between 0.90× and 0.96×. [V8 previous optimizer](results/hub-inlines-node-off-combined-forward.jsonl), [JSC previous optimizer](results/hub-inlines-bun-off-combined-forward.jsonl), [V8 handwritten](results/hub-inlines-node-hand-combined-forward.jsonl), [JSC handwritten](results/hub-inlines-bun-hand-combined-forward.jsonl).

The handwritten four-record comparison also has pure GP SWAR, pure SIMD and half-and-half versions. Against GP, the mixed record comparisons reached 1.19–1.20× on V8 and 1.07× on JavaScriptCore. Against SIMD, they reached 0.89–0.90× and 0.97–0.98×. All three use the same group size. The samples record other desktop activity. [V8 mixed versus SIMD](results/hub-eqmix-node-vectors-forward.jsonl), [JSC mixed versus GP](results/hub-eqmix-bun-gp-forward.jsonl).

The installed utf-as high-level encoder uses a full comparison mask for UTF-16 surrogate tags. Changing only that predicate measured within 1% of the previous optimizer on dense emoji, emoji followed by ASCII, and ASCII. The complete Canada, CITM and Twitter json-as models compiled identically across the three experimental profiles, as did the original 24 separately compiled programs with the two experimental rules enabled and disabled at both targets. On M4, the same five record programs reached 1.46–2.27× plain SIMD on V8 and 1.56–2.15× on JavaScriptCore. Both engines measured within 1.2% of handwritten throughout. [V8 encoder](results/hub-equality-node-utf-off-forward.jsonl), [JSC encoder](results/hub-equality-bun-utf-off-forward.jsonl).

Run `npm run build:transform && sh corpora/vector-equality/build.sh` from the repository root with the pinned utf-as sibling. Under the benchmark lock run `sh corpora/vector-equality/schedule.sh build/corpora/vector-equality corpora/applications/run.mjs ../json-as/assembly/__benches__/payloads/twitter.min.json hub`. The `measure.sh` script also accepts `corpora/vector-equality/utf.mjs` between the application runner and payload to exercise the installed encoder. Use `mix.sh` with the same arguments as `schedule.sh` for GP versus SIMD. Run `sh corpora/vector-equality/models.sh` after building the pinned json-as model fixtures to reproduce the whole-model checks.

### Whole-record equality without SIMD

With SIMD disabled, `AS_SIMD_FULL_MASKS=1` reduces a whole integer comparison
mask directly from two 64-bit words per input. The generated code XORs the
word pairs, ORs the differences, and tests for zero. The rule applies when
the mask samples every comparison lane and the word builder can emit both
operands in source order. Floating-point comparisons retain their lane
semantics for signed zero and NaNs.

On ARM64, the record corpus built to 4,923 bytes with the rule, compared
with 6,714 for the existing SWAR optimizer, 7,377 for the direct polyfill,
and 5,091 for the handwritten GP program. The four integer lane-width
exports share one Wasm function. The pinned Wago runner independently
counts identical records and valid surrogate groups and checks every profile
against those counts.

For the four record exports, throughput at 64 KiB was about 1.50–1.52×
the direct polyfill and within 1.3% of the previous optimizer across the
three engines. The reduction still receives two heap-allocated fallback
vectors from the caller on each iteration, leaving a large gap to stock
SIMD and handwritten GP code. The rates below are geometric means across
the four exports measured in direct pairs. The host was on AC with an
active background VM. [Raw samples and per-kernel rates](vector-equality/full-record-arm64.tar.gz).

| Runtime | Stock SIMD MiB/s | Automatic SWAR MiB/s |
| --- | ---: | ---: |
| V8 | 24,111 | 281 |
| JavaScriptCore | 24,150 | 342 |
| Wago | 14,999 | 232 |

```sh
npm run build:transform
for engine in v8 jsc wago; do
  sh corpora/vector-equality/build.sh --swar-full arm64 "$engine"
done
root=build/corpora/vector-equality
sh corpora/json-as/digit-runs/build-wago.sh "$root/full-wago-runner"
node corpora/vector-equality/full-input.mjs build/twitter.min.json "$root/full-input.bin"
"$root/full-wago-runner/wago" "$root/full-arm64-wago" "$root/full-input.bin" \
  check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 full-equality
atock -t bench -d 'as-simd: full record equality across SIMD and SWAR' -e 2m -- \
  sh corpora/vector-equality/measure-full.sh arm64 "$root/full-input.bin" "$root/full-results"
node corpora/vector-equality/report-full.mjs arm64 "$root/full-input.bin" "$root/full-results"
```

The optimizer now carries packed words through boolean helpers when every
return path compares the same two complete vectors. It removes selector
branches only when their conditions and arguments are free of side effects.
For the record corpus, this removes both fallback allocations inside the
loop. The surrogate-tag loop also keeps its masked vector in word locals.

At 64 KiB, the record rates are geometric means across the four lane-width
exports. Both process orders were measured on M4 Max on AC power with an
active background VM. The columns against previous SWAR and handwritten
GP use their own paired runs.

| Runtime | Stock SIMD MiB/s | Automatic SWAR MiB/s | vs. stock | vs. previous SWAR | vs. handwritten GP |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 24,570 | 26,541 | 1.08× | 92.21× | 0.81× |
| JavaScriptCore | 24,276 | 27,514 | 1.13× | 79.89× | 0.76× |
| Wago | 14,741 | 17,854 | 1.21× | 77.01× | 0.80× |

On surrogate tags, automatic SWAR reached 16,702 MiB/s on V8,
30,170 on JavaScriptCore, and 12,285 on Wago. That was 0.69×, 1.33×,
and 0.79× stock SIMD, respectively. The ARM64 `-O3` SIMD-free profiles
select the helper rewrite by default and rebuild the measured module
byte-for-byte. Use `AS_SIMD_WORD_EQUALITY_HELPERS=0` to turn it off.
[Raw samples and per-kernel comparisons](vector-equality/helper-record-arm64.tar.gz).

```sh
for engine in v8 jsc wago; do
  sh corpora/vector-equality/build.sh --swar-helpers arm64 "$engine"
done
atock -t bench -d 'as-simd: allocation-free record comparisons' -e 2m -- \
  sh corpora/vector-equality/measure-full.sh arm64 "$root/full-input.bin" "$root/helpers-results" 65536 helpers
node corpora/vector-equality/report-full.mjs arm64 "$root/full-input.bin" "$root/helpers-results" helpers
```

Use the same fixture and Wago runner as above. To replay the archived
results, extract the samples into `"$root/helpers-results"` and run the reporter.

### Grouping allocation-free record comparisons

The ARM64 `-O3` SIMD-free profiles now group eight record comparisons per
backedge. The loop combines the eight booleans in a balanced sum. A span
check lets it use immediate load offsets and leaves the original loop in
charge of short tails and potentially trapping or wrapping inputs. Tests
also check the last loaded pointer and the final post-decrement value.

The batch compared four- and eight-record groups at 64 KiB and 1 MiB on
M4 Max. Eight records won overall across the three engines. At 1 MiB,
geometric means across the four record exports were as follows. Each ratio
uses its own paired comparison. Per-kernel rates varied with background
VM and desktop activity. [Raw samples and per-kernel rates](vector-equality/batch-record-arm64.tar.gz).

| Runtime | Stock SIMD MiB/s | Automatic SWAR MiB/s | vs. stock | vs. ungrouped SWAR | vs. handwritten GP |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 25,166 | 33,403 | 1.33× | 1.28× | 1.04× |
| JavaScriptCore | 23,696 | 34,795 | 1.47× | 1.30× | 1.01× |
| Wago | 17,302 | 31,978 | 1.85× | 1.57× | 1.24× |

At 64 KiB, the eight-record schedule reached 1.47×, 1.64×, and 1.79×
stock SIMD on V8, JavaScriptCore, and Wago. The default builds reproduce
the measured eight-record Wasm byte-for-byte. Set `AS_SIMD_WORD_EQUALITY_BATCH=0`
to restore the ungrouped loop.

```sh
for width in 4 8; do
  for engine in v8 jsc wago; do
    sh corpora/vector-equality/build.sh --swar-batch"$width" arm64 "$engine"
  done
done
node corpora/vector-equality/full-input.mjs build/twitter.min.json "$root/full-input-1m.bin" 1048576
atock -t bench -d 'as-simd: record equality batch widths' -e 3m -- sh -eu -c '
  root=$1
  for width in 4 8; do
    for size in 65536 1048576; do
      fixture="$root/full-input.bin"
      if [ "$size" = 1048576 ]; then fixture="$root/full-input-1m.bin"; fi
      sh corpora/vector-equality/measure-full.sh arm64 "$fixture" "$root/batch-results/$width-$size" "$size" "batch$width"
    done
  done
' sh "$root"
node corpora/vector-equality/report-full.mjs arm64 "$root/full-input-1m.bin" "$root/batch-results/8-1048576" batch8
```

The fixture for 64 KiB and the Wago runner come from the earlier build.
Extract the archive into `"$root/batch-results"` to replay either size.

### Horizontal integer sums and grayscale image comparison

Scalar extraction of every lane moves data out of SIMD registers inside the loop. For an integer sum, each vector lane can accumulate across iterations and the loop can sum the lanes once on exit. The transform widens signed and unsigned byte and halfword inputs before adding. It retains 32- or 64-bit wraparound at the original scalar width, preserves observable scratch values, and checks that other operations and the loop guard are independent of each delayed sum. It can defer multiple independent sums in the same loop. [Optimizer](../transform/src/horizontal-sum.ts), [AssemblyScript kernels](horizontal-sum/index.ts), [narrow and 64-bit inputs](horizontal-sum/lanes.ts).

At 64 KiB on the Ryzen 7 7800X3D, the following ratios compare identical AssemblyScript compiled with plain ASC and with as-simd. Each process alternated the module order for nine rounds. The reported ratios combine two processes with opposite initial module orders.

| Workload | V8 | JavaScriptCore |
|---|---:|---:|
| 32-bit counter totals | 5.74× | 5.78× |
| PCM16 dot-product correlation | 4.77× | 4.39× |
| Sum of grayscale absolute differences | 2.49× | 1.55× |
| Grayscale brightness from widened bytes | 3.71× | 1.75× |
| Unsigned / signed byte totals from lane extracts | 14.91× / 13.78× | 6.66× / 6.87× |
| Unsigned / signed halfword totals from lane extracts | 9.81× / 12.04× | 9.38× / 8.32× |
| 64-bit timestamp deltas | 3.14× | 3.19× |

The first four generated programs reached 1.02–1.26× the hand-written vector accumulators on V8 and 1.00–1.57× on JavaScriptCore. Compiling that handwritten code through the same optimizer brought the two within 1%. For narrow and 64-bit totals, the optimizer and transformed handwritten programs also measured within 1.1%. [V8 plain](results/hub-hsumgroup-node-plain-forward.jsonl), [JavaScriptCore hand](results/hub-hsumgroup-bun-hand-forward.jsonl), [V8 narrow lanes](results/hub-hsumlanes-node-lanes-plain-forward.jsonl), [JavaScriptCore narrow lanes](results/hub-hsumlanes-bun-lanes-plain-forward.jsonl).

On the M4 Max the grouped rewrite reached 1.48× / 1.70× for counter totals and 1.35× / 1.72× for PCM correlation on V8 / JavaScriptCore. The widened absolute-difference loop fell to 0.92× on V8, and 64-bit sums fell to 0.84× / 0.86×. The portable target keeps its original 64-bit loop and its single widened byte sum over an arithmetic expression. An explicitly selected JavaScriptCore engine can optimize the latter. Byte and halfword totals reached 1.68–3.44× on M4/V8 and 3.41–6.07× on M4/JavaScriptCore. [M4 V8](results/arm64-hsumgroup-node-plain-forward.jsonl), [M4 JSC](results/arm64-hsumgroup-bun-plain-forward.jsonl), [M4 lane widths](results/arm64-hsumlanes-bun-lanes-plain-forward.jsonl).

The full image comparator computes three statistics in one pass over two grayscale rasters: absolute error, squared error, and brightness. Its input generator draws the 480 polygon rings in the pinned Canada GeoJSON twice, with a one-pixel shift and a contrast change. The runner times all comparison work over the finished rasters. It checks all three 32-bit outputs against a scalar pixel loop. Compiling the same source with SIMD disabled and the as-simd fallback produced the same results at all three sizes. [Image comparison](horizontal-sum/scene.ts), [raster input generation](horizontal-sum/scene-input.mjs), [runner and oracle](horizontal-sum/scene.mjs).

| Full raster | Ryzen V8 | Ryzen JavaScriptCore | M4 V8 | M4 JavaScriptCore |
|---|---:|---:|---:|---:|
| 320 × 192 | 2.28× | 1.81× | 2.24× | 1.58× |
| 1024 × 640 | 2.29× | 1.81× | 2.25× | 1.59× |
| 2048 × 1280 | 2.30× | 1.81× | 2.26× | 1.59× |

The V8 listing on Ryzen contains 27 static `vpextrd` instructions in the plain comparator and nine in each of the generated and handwritten optimized comparators. These counts cover each complete function. [Native instructions](results/hub-reduction-native.json).

These are same-source plain-SIMD comparisons. All twelve were within 1% of the handwritten comparator compiled with as-simd. Relative to the handwritten comparator compiled with plain ASC, Ryzen/V8 measured about 1.04×, Ryzen/JavaScriptCore about 0.97×, and the M4 engines 1.00–1.02×. [Ryzen V8](results/hub-raster-node-plain-forward.jsonl), [Ryzen JavaScriptCore](results/hub-raster-bun-plain-forward.jsonl), [M4 V8](results/arm64-raster-node-plain-forward.jsonl), [M4 JavaScriptCore](results/arm64-raster-bun-plain-forward.jsonl).

The SIMD-free transform can now fold an unsigned byte or halfword horizontal
sum through a widening helper. It keeps eligible producers in packed word
locals, so the raster can share the same absolute differences across the
absolute and squared error totals. In the ARM64 V8 build, the allocation
counter dropped from 57,347 to zero per 64 KiB image compared with
`683b830a`. The earlier timing rows use native SIMD. Run
`npm run build:transform && sh corpora/horizontal-sum/scene-swar.sh` to check
the three scene statistics and a separate halfword total on V8,
JavaScriptCore, and Wago. [AssemblyScript check](horizontal-sum/scene-swar-check.ts).

For squared error, the SIMD-free optimizer combines the two widened byte
square-and-sum operations. Each 64-bit multiplication squares two byte
values placed 18 bits apart. The cross terms stay between the square
fields, even when all four bytes are 255. In the ARM64 V8 raster loop,
this replaces sixteen 32-bit multiplies with eight 64-bit multiplies for
the squared-error term. The separate lane oracle checks all byte pairs
and the maximum four-byte total. Set `AS_SIMD_WORD_BYTE_SQUARES=0` for the
previous sequence when comparing the code generated from the same source.

`AS_SIMD_WORD_BYTE_PRODUCTS=1` enables the same packing for unsigned
byte dot products across two different inputs, such as local image
correlation. The standalone correlation path in the fixture uses eight
64-bit multiplies and has no calls. The default build uses two halfword
dot helpers. The corpus checks independent input planes, swapped dot
operands, and the maximum result on V8, JavaScriptCore, and Wago.

[The image-moments workload](horizontal-sum/image-moments.ts) computes
the two brightness totals, two squared totals, and cross-product total
needed for normalized correlation. Each output record covers at most
65,536 pixels so its integer totals fit in 32 bits. This compares
the default SWAR lowering with packed cross-products, with and without
forced inlining. The forced-inline ARM64 V8 build is 5,158 bytes versus
5,223 with outlined square helpers and removes two loop-body calls.

Set `AS_SIMD_IMAGE_MOMENTS=1` for the build, check, and measurement
commands below and use `root=build/image-moments` to select this workload.
The oracle includes dense and map inputs, all-255 inputs, empty input,
and a partial final tile.

The raster schedule comparison pairs the original source and handwritten
SIMD accumulators with native as-simd, the direct SIMD-free polyfill, and
optimized SWAR. The two mixed schedules leave residual and squared error
in SIMD and accumulate brightness in packed GP registers. They differ in
whether brightness reads come from vector lane extracts or a separate
pair of 64-bit loads. The sparse control keeps brightness in SIMD and skips
both error terms for equal blocks. Equal blocks account for 61% of the
64 KiB map and 84% of the 1 MiB map. The dense controls have no equal
blocks.

All eight schedules passed on V8, JavaScriptCore, and Wago canary
`40aa8e2f4`. The older Wago pin `227dfd64` hit an ARM64 register-allocation
error compiling the optimized SWAR loop. The comparison uses the same
canary revision for every Wago profile.

At 1 MiB on M4 Max, rates are MiB/s of one input plane.

| Input | Engine | Stock SIMD | Direct polyfill | Optimized SWAR | Native as-simd | Handwritten SIMD | Mixed GP loads | Sparse SIMD |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Map | V8 | 8,734 | 36 | 2,145 | 19,390 | 19,570 | 18,221 | 19,134 |
| Map | JavaScriptCore | 8,017 | 42 | 2,269 | 12,503 | 12,425 | 14,764 | 16,504 |
| Map | Wago | 6,531 | 33 | 1,916 | 10,630 | 10,279 | 10,880 | 10,200 |
| Dense | V8 | 8,975 | 36 | 2,218 | 20,329 | 19,349 | 17,962 | 15,804 |
| Dense | JavaScriptCore | 8,125 | 45 | 2,296 | 12,662 | 12,621 | 14,899 | 10,830 |
| Dense | Wago | 6,346 | 32 | 1,834 | 10,402 | 10,008 | 10,550 | 8,591 |

The direct GP loads gained 18–19% over handwritten SIMD in the paired
JavaScriptCore runs and 5–6% in Wago's rotating runs. V8 lost 9% on both
inputs. The sparse schedule gained 31% on the map and lost 14% on dense
input in JavaScriptCore. The capture used commit `f4b25d03` on AC power
with an active background VM. The stock SIMD column uses the baseline
from the native as-simd pair on the JavaScript engines.
[Raw samples, module hashes, and replay summaries](horizontal-sum/raster-schedules-arm64.tar.gz).

~~~sh
npm run build:transform
arch=arm64
root=build/raster-comparison
sh corpora/horizontal-sum/scene-schedule.sh "$arch" build ../json-as/assembly/__benches__/payloads/canada.min.json
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-canary" corpora/stream-order/wago.go 40aa8e2f4d6be40040bc2dca142cf85482c389a0
sh corpora/horizontal-sum/scene-schedule.sh "$arch" check "$root/wago-canary/wago"
atock -t bench -d 'as-simd: raster GP and SIMD schedules' -e 10m -- \
  sh corpora/horizontal-sum/scene-schedule.sh "$arch" measure "$root/wago-canary/wago"
~~~

Each `summary.jsonl` under `build/raster-comparison/results` reports
MiB/s of one input plane. The JavaScript measurements pair the mixed and
sparse schedules with handwritten SIMD. Wago rotates all eight schedules.

Set `AS_SIMD_RASTER_AUTO_MIXED=1` and use `root=build/raster-auto-mixed`
to compare the automatic GP-load rule against the previous transform
and handwritten SIMD. It compiles the original raster source with
`AS_SIMD_MIXED_BYTE_SUM=1`. The rule uses two 64-bit loads for one
unsigned byte sum while other loop reductions stay in SIMD. Before
reloading, the transform checks that the original full-vector load
still describes the same bytes. A preceding store or address overwrite
invalidates that proof and leaves the sum in SIMD.
[Offset, aliasing, and trap checks](horizontal-sum/mixed-byte-sum-check.mjs).

The ARM64 JavaScriptCore profile selects this schedule by default for
three additive reductions consisting of two unsigned byte sums and a
pair of halfword dot products, when exactly one of the byte sums can
reuse a proven full-width load. V8 and Wago use the SIMD schedule by
default. The three default builds reproduce the selected measured
modules byte for byte. Set `AS_SIMD_MIXED_BYTE_SUM=0` to disable the rule.

The table reports mixed-schedule input MiB/s and the change relative to
the all-SIMD transform. JavaScriptCore and V8 use pairs in both module
orders. Wago rotates the schedules. The JavaScriptCore mixed schedule
was 17–18% faster than handwritten SIMD in separate paired runs.
The capture used an M4 Max on AC with active Spotlight indexing and
a background virtual machine.
[Raw samples, module hashes, and replay summaries](horizontal-sum/raster-auto-mixed-arm64.tar.gz).

| Input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Map, 64 KiB | 18,772 (−4.5%) | 14,266 (+16.8%) | 10,662 (+3.0%) |
| Map, 1 MiB | 19,189 (−4.5%) | 15,127 (+20.3%) | 11,459 (+3.5%) |
| Dense, 64 KiB | 18,903 (−4.7%) | 14,483 (+14.9%) | 10,875 (+3.6%) |
| Dense, 1 MiB | 18,663 (−3.7%) | 14,697 (+19.0%) | 11,774 (+5.5%) |

Use `AS_SIMD_RASTER_AUTO_MIXED=early` and `root=build/raster-auto-early`
to compare two more generated schedules. They accumulate the byte sum
after the statement that first reads the vector, before the following
error reduction. The second variant also disables horizontal sum loop
unrolling. In the ARM64 JavaScriptCore Wasm listing, the early schedule
places the GP loads before the SIMD dot products. The original automatic
schedule places them after the dot products. Both schedules passed the
map and dense oracles on V8, JavaScriptCore, and Wago.

Use `AS_SIMD_RASTER_AUTO_MIXED=batch` and `root=build/raster-auto-batch`
for the packed accumulation experiment. The transform sums four
blocks into 16-bit fields before performing the horizontal multiply
once. Each original wide load remains in order, including in the
original single-block tail. The handwritten group uses the same
packed reduction and spells out the four vector calculations. Both
passed the map and dense oracles across all three engines. The
existing plain, handwritten, and transformed controls reproduced
the previous capture's Wasm byte for byte.

These rates are input MiB/s at 1 MiB. Parentheses compare the
automatic batch with its matched per-block mixed control. The
batched version remains opt-in via `AS_SIMD_MIXED_BYTE_SUM=batch`.
The M4 Max was on AC with Spotlight indexing and a background VM.
[Raw samples, module hashes, and replay summaries](horizontal-sum/raster-auto-batch-arm64.tar.gz).

| Runtime | Map, handwritten batch | Map, automatic batch | Dense, handwritten batch | Dense, automatic batch |
| --- | ---: | ---: | ---: | ---: |
| V8 | 20,034 | 20,071 (+3.1%) | 20,109 | 20,098 (+4.1%) |
| JavaScriptCore | 14,113 | 14,962 (−0.6%) | 14,837 | 14,677 (+0.8%) |
| Wago | 11,352 | 10,650 (−8.1%) | 10,747 | 10,600 (−7.4%) |

Run `npm run build:transform && sh corpora/horizontal-sum/build.sh` with the pinned json-as checkout. Under the host lock, run `sh corpora/horizontal-sum/map.sh build/corpora/horizontal-sum corpora/horizontal-sum/scene.mjs ../json-as/assembly/__benches__/payloads/canada.min.json hub`. For the nine individual programs use `sh corpora/horizontal-sum/measure.sh build/corpora/horizontal-sum corpora/applications/run.mjs ../json-as/assembly/__benches__/payloads/twitter.min.json hub schedule` and repeat with `lanes` in place of `schedule`.

With a nonzero seed, the optimizer also recognizes a scalar accumulator at any position in a chain of lane additions. Grouped and left-associated source produced byte-identical optimized modules for both counters and signed PCM correlation. Relative to same-source plain SIMD, counters reached **6.15× on Ryzen/V8 and 5.82× on JavaScriptCore**. PCM correlation reached **5.04× and 4.25×**. Build with `sh corpora/horizontal-sum/association.sh` and use `association` as the mode in the measurement command above. [Source](horizontal-sum/association.ts), [V8 samples](results/hub-hsumassoc-node-assoc-plain-forward.jsonl), [JavaScriptCore samples](results/hub-hsumassoc-bun-assoc-plain-forward.jsonl).

### Bitwise reductions across records

The three programs compute which flags differ between record streams, intersect the flags present in every record, and XOR-fold 64-bit words into a seeded checksum. Each uses ordinary SIMD loads and scalar lane extractions. The portable, ARM64 and x64 transforms recognize AND, OR and XOR across every 32-bit or 64-bit lane, keep the partial result in a vector register, and extract lanes after the loop. Setting `AS_SIMD_BITWISE_REDUCTIONS=0` disables the rule. The build checks zero-length inputs, unaligned loads, each individual bit, nonzero seeds and boundary traps against scalar oracles, including with SIMD disabled. [Source](horizontal-sum/bitwise.ts), [oracle](horizontal-sum/bitwise.mjs).

| Ryzen, 64 KiB | V8 vs plain SIMD | JavaScriptCore vs plain SIMD | V8 vs handwritten | JavaScriptCore vs handwritten |
|---|---:|---:|---:|---:|
| Changed flags | 4.95× | 4.70× | 1.35× | 1.71× |
| Common flags | 5.68× | 5.83× | 1.01× | 1.34× |
| 64-bit checksum | 3.12× | 3.28× | 1.02× | 1.34× |

On M4 Max, changed flags, common flags and checksums reached **1.34×, 1.43× and 1.66× plain SIMD on V8**, and **1.70×, 1.64× and 1.66× on JavaScriptCore**. The three deployment profiles produce byte-identical Wasm for this source. [M4 V8](results/arm64-hsumbits-node-bits-plain-forward.jsonl), [M4 JavaScriptCore](results/arm64-hsumbits-bun-bits-plain-forward.jsonl).

On Ryzen, compiling the handwritten implementation with the transform put all three within 2% of the automatic version on both engines. Build with `sh corpora/horizontal-sum/bitwise.sh`, then run the horizontal-sum measurement command with `bitwise` as the last argument. [Ryzen V8 vs plain](results/hub-hsumbits-node-bits-plain-forward.jsonl), [JavaScriptCore vs plain](results/hub-hsumbits-bun-bits-plain-forward.jsonl), [V8 vs handwritten](results/hub-hsumbits-node-bits-hand-forward.jsonl), [JavaScriptCore vs handwritten](results/hub-hsumbits-bun-bits-hand-forward.jsonl).

### Byte and halfword flag reductions

Five additional programs fold packet parity, status unions and flag intersections across byte or halfword records. The transform accumulates records with SIMD, folds the remaining packed word with GP shifts and Boolean operations, and applies the original signed or unsigned extraction. For unsigned AND with a 32-bit seed, an empty input must preserve all 32 seed bits. Reading the original block count once let JavaScriptCore achieve 1.92× the initial version that tracked loop entry inside every iteration. The five programs compile from ordinary AssemblyScript with no package imports. [Source](horizontal-sum/narrow-bits.ts), [scalar oracles](horizontal-sum/narrow-bits.mjs).

| 64 KiB | Packet byte parity | Halfword status union | Signed byte intersection | Signed halfword parity | Required halfword flags |
|---|---:|---:|---:|---:|---:|
| Ryzen V8 vs plain SIMD | 23.10× | 12.14× | 27.89× | 14.57× | 11.50× |
| Ryzen JavaScriptCore vs plain SIMD | 22.27× | 11.29× | 28.27× | 15.03× | 10.45× |

Relative to handwritten SIMD compiled with plain ASC, the automatic version reached 1.01–1.03× on V8 and 1.34–1.98× on JavaScriptCore. Compiling the hand implementation with the transform put both versions within 1% in all ten comparisons. Build with `sh corpora/horizontal-sum/narrow-bits.sh`, then use `entry` as the last argument to the horizontal-sum measurement command. [Ryzen V8](results/hub-hsumentry-node-narrow-plain-forward.jsonl), [Ryzen JavaScriptCore](results/hub-hsumentry-bun-narrow-plain-forward.jsonl), [loop-entry comparison](results/hub-hsumentry-bun-narrow-auto-forward.jsonl).

### Decimal digit schedules in the Canada serializer

The complete Canada model includes 111,126 coordinates. Four GP and SIMD schedules for its binary64 formatter stayed within 1.3% of their matched controls on Ryzen V8, JavaScriptCore, and Wago. [Formatter experiments, correctness checks, and throughput](json-as/float-digits).

### Whole-model call specialization

Running Binaryen's monomorphization pass before as-simd changed the binary for each full json-as model. On Ryzen, all six model/engine pairs round-tripped exactly. Across parsing and serialization the measured ratios ranged from 0.984× to 1.011× the existing x64 optimizer. On the installed utf-as public encoder, dense emoji, emoji followed by ASCII, and ASCII were all within 1% on both engines. Both low-level transcoders compiled byte-identically. The specialization pass remains an experiment. Rebuild with `sh corpora/specialization/build.sh && sh corpora/specialization/utf.sh` after generating the pinned model fixtures. [Pass](specialization/inject.mjs), [Canada parse and serialize](results/hub-specialize-node-canada-forward.jsonl), [CITM](results/hub-specialize-bun-citm_catalog-forward.jsonl), [Twitter](results/hub-specialize-node-twitter-forward.jsonl).

### Six independently compiled multi-input streams

The independent M4 and Ryzen builds confirmed that one pointer-terminated vector per iteration improves on the previous portable schedule by 1.05× on Ryzen/V8, 1.15× on Ryzen/JavaScriptCore and 1.07× on M4/JavaScriptCore. M4/V8 measured 0.99×. The comparison includes the two PCM loops, luma blend, morphology, bitmap difference and RAID parity. [Ryzen](results/hub-cursorstand-bun-current-portable-forward.jsonl), [M4](results/arm64-cursorstand-bun-current-portable-forward.jsonl).

When the deployment engine is JavaScriptCore, four ordered vector operations per iteration were faster on both architectures. Across all six this schedule reached **1.30× the previous portable optimizer on Ryzen and 1.23× on M4**. The geometric mean against handwritten code was **1.00× on both CPUs**. The largest individual shortfall against hand was under 1%. With `AS_SIMD_ENGINE=jsc` and SIMD enabled, both the portable and ARM64 profiles now choose the four-vector schedule. The build compares each resulting binary against the measured candidate. `AS_SIMD_PORTABLE_STREAMS=0` restores the earlier profile. [Ryzen vs previous](results/hub-jscstand-bun-current-portable-forward.jsonl), [M4 vs previous](results/arm64-jscstand-bun-current-portable-forward.jsonl), [Ryzen vs handwritten](results/hub-jscstand-bun-hand-forward.jsonl), [M4 vs handwritten](results/arm64-jscstand-bun-hand-forward.jsonl).

After building the current 24 standalone programs, run `node corpora/compact-backedge/individual.mjs build` and `node corpora/compact-backedge/individual.mjs build-jsc`. Under the host lock run `sh corpora/compact-backedge/standalone.sh ../json-as/assembly/__benches__/payloads/twitter.min.json build/corpora/compact-individual hub jsc`. Omit the final argument for the single-vector cursor comparison.

### Complete lossless audio encoding

The single-frame encoder writes a FLAC file with STREAMINFO, a mono verbatim subframe, optional wasted bits and both frame checksums. Its PCM input is the 2,000-sample 8 kHz tone from Wago’s FFprobe corpus (SHA-256 `bc97571b85e6d48658007748614b48c2b303e6a7f2a534035e9a8be761934969`). The 12-bit case clears the four low bits of each sample. The long case repeats the original tone to 65,535 samples. Times include header generation, sample analysis, packing and checksumming. The benchmark warms up each Wasm instance, including any checksum table initialization. [AssemblyScript source](flac/encode.ts), [WAV fixture](flac/tone.wav), [FLAC format specification](https://www.rfc-editor.org/rfc/rfc9639.html).

Generating only the narrow SIMD reduction sped up the full encoder by 1.07–1.09× on Ryzen. Two handwritten checksum alternatives process four or eight bytes per iteration using extra tables. A third uses polynomial arithmetic with ordinary integer registers. The first automatic schedule recognizes the original byte-at-a-time CRC recurrence, checks all 256 entries against the CRC-16 polynomial 0x8005, and uses a SIMD byte shuffle plus GP shifts, XOR and parity. Small inputs, different table contents and shared memory retain the original behavior. The guard protects short or partially accessible tables. Set `AS_SIMD_CRC_FOLD=0` to disable the rule. The final original iterations preserve the full scalar accumulator, including its upper 16 bits. [Table variants](flac/crc-slice.ts), [arithmetic variant](flac/crc-fold.ts), [guard tests](flac/check-rule.mjs).

| Ryzen 7 7800X3D | 2,000 samples | 2,000 samples, 12-bit | 65,535 samples |
|---|---:|---:|---:|
| V8 vs plain SIMD | 5.60× | 2.45× | 5.72× |
| JavaScriptCore vs plain SIMD | 5.97× | 2.49× | 6.08× |
| V8 vs handwritten eight-table checksum | 1.04× | 1.13× | 1.14× |
| JavaScriptCore vs handwritten eight-table checksum | 1.21× | 1.07× | 1.21× |

Rebuild with `sh corpora/flac/build.sh`. For an independent decoder check, run `node corpora/flac/run.mjs build/corpora/flac/rule.wasm build/corpora/flac/plain.wasm corpora/flac/tone.wav --ffmpeg`. FFmpeg reproduced the input PCM for every case, including silence and non-byte-aligned outputs. Under the host lock, run `sh corpora/flac/measure.sh build/corpora/flac corpora/flac hub rule` to measure both engines in both module orders. [V8 vs plain](results/hub-flac-rule-node-plain-forward.jsonl), [JavaScriptCore vs plain](results/hub-flac-rule-bun-plain-forward.jsonl), [V8 vs handwritten](results/hub-flac-rule-node-slice-8-forward.jsonl), [JavaScriptCore vs handwritten](results/hub-flac-rule-bun-slice-8-forward.jsonl).

The current x64 schedule computes eight independent residues in two SIMD registers. Each residue consumes every eighth 32-bit word. The transform combines them in stream order and reconstructs the checksum with GP shifts, XORs and parity. A three-way experiment used the same 32-byte groups for all-SIMD, all-SWAR and half-and-half processing. The mixed version reached 1.09–1.60× packed SWAR and 0.85–0.99× SIMD across the six Ryzen file/engine cases. The default keeps the bulk residue calculations in SIMD. [Three schedules](flac/crc-striped.ts), [V8 mixed vs SIMD](results/hub-flac-striped-node-striped-0-forward.jsonl), [JavaScriptCore mixed vs SWAR](results/hub-flac-striped-bun-striped-2-forward.jsonl).

| Current x64 automatic encoder | 2,000 samples | 2,000 samples, 12-bit | 65,535 samples |
|---|---:|---:|---:|
| V8 vs plain SIMD | 12.65× | 2.95× | 13.95× |
| JavaScriptCore vs plain SIMD | 12.45× | 2.94× | 12.82× |
| V8 vs handwritten all-SIMD residues | 1.03× | 1.00× | 1.02× |
| JavaScriptCore vs handwritten all-SIMD residues | 1.22× | 1.00× | 0.98× |

Build the experimental implementations and check that the x64 default emits the measured automatic module with `sh corpora/flac/striped.sh` after `build.sh`. Use `parallel` as the measurement mode and `AS_SIMD_CRC_STRIPES=0` for the earlier GP folding schedule. [V8 vs plain](results/hub-flac-parallel-node-plain-forward.jsonl), [JavaScriptCore vs plain](results/hub-flac-parallel-bun-plain-forward.jsonl), [V8 vs handwritten SIMD](results/hub-flac-parallel-node-striped-0-forward.jsonl), [JavaScriptCore vs handwritten SIMD](results/hub-flac-parallel-bun-striped-0-forward.jsonl).

With SIMD disabled, the x64 transform folds the same bytewise CRC-16 into eight independent residues, packed two per 64-bit general-purpose register. On the Ryzen 7 7800X3D, a 64 KiB stream reached **8.50× the original table loop and 1.80× the handwritten polynomial fold on V8**. JavaScriptCore reached **7.67× and 1.56×**. At 512 bytes the ratios were 5.03× / 1.11× on V8 and 4.54× / 0.99× on JavaScriptCore. Enabling the rewrite in the complete SIMD-disabled encoder raised throughput by 20–31% on V8 and 24–38% on JavaScriptCore across the three recordings. The complete fallback still ran slower than the native SIMD encoder. Build with `sh corpora/flac/scalar.sh` after the FLAC corpus build. [64 KiB V8 vs original](results/hub-scalarc16-node-65536-plain-forward.jsonl), [V8 vs hand](results/hub-scalarc16-node-65536-hand-forward.jsonl), [JavaScriptCore vs hand](results/hub-scalarc16-bun-65536-hand-forward.jsonl).

Grouping bytes by source word and shift distance lets the scalar fallback exchange the byte order of eight PCM samples without extracting sixteen individual bytes. With the packed CRC enabled in both builds, this raised complete FLAC throughput by **2.11× / 2.18×** on V8 for 2,000 / 65,535 samples, and **2.16× / 2.20×** on JavaScriptCore. Clearing the four low sample bits selects another encoding path and measured 1.00× / 0.98×. The fallback reached 48–59% of untransformed native SIMD throughput across the three recordings. The transform accepts constant shuffles over two vector locals in all six standard integer and float lane namespaces. [V8 samples](results/hub-flac-permute-node-swar-forward.jsonl), [JavaScriptCore samples](results/hub-flac-permute-bun-swar-forward.jsonl).

Collapsing a horizontal AND, OR or XOR over every lane of a vector keeps the fallback's two words in GP registers and sign-extends once at the end for signed extracts. With the packed shuffle and CRC already enabled, this added **1.57–1.67×** for complete FLAC encoding on V8 and **1.37–1.40×** on JavaScriptCore. The combined fallback reached **0.75–0.81× plain native SIMD**. Native SIMD with the full x64 transform remains faster for all three recordings. [V8 vs previous fallback](results/hub-flac-packed-node-permute-forward.jsonl), [JSC vs previous fallback](results/hub-flac-packed-bun-permute-forward.jsonl), [V8 vs native SIMD](results/hub-flac-packed-node-plain-forward.jsonl).

A vector loop load whose consumers only read its words can reuse one private object. This includes bitwise operations whose *results* escape: each result has its own storage. Removing repeated allocation in the PCM analysis loop yielded the following full-file throughput on Ryzen. Run `sh corpora/flac/build.sh && sh corpora/flac/scalar.sh` after building the transform. The `reused.wasm` build uses the default x64 optimizer with SIMD explicitly disabled.

| Samples | V8 vs previous fallback | V8 vs plain SIMD | JavaScriptCore vs previous fallback | JavaScriptCore vs plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| 2,000 original | 4.43× | 3.58× | 3.42× | 2.88× |
| 2,000 with four low bits cleared | 3.03× | 2.32× | 2.70× | 2.18× |
| 65,535 original | 4.76× | 3.83× | 3.60× | 3.08× |

The transformed scalar build reached 23–79% of the transformed native SIMD encoder's throughput. The native SIMD comparison includes the faster eight-residue vector CRC. FFmpeg decoded all eleven correctness fixtures to their original PCM. [V8 vs pure SIMD](results/hub-flac-reused-node-plain-forward.jsonl), [JSC vs pure SIMD](results/hub-flac-reused-bun-plain-forward.jsonl), [V8 vs optimized SIMD](results/hub-flac-reused-node-parallel-forward.jsonl), [JSC vs optimized SIMD](results/hub-flac-reused-bun-parallel-forward.jsonl).

Across the original 24 programs, the packed shuffle, reduction and storage changes improved scalar-only throughput by **1.14× on V8 and 1.13× on JavaScriptCore** relative to the preceding scalar profile. Almost all of this came from packed byte swapping (22.54× and 19.71×). This fallback reached 0.12× / 0.13× native SIMD across all 24. Reproduce with `sh corpora/applications/packed.sh build` and, under the benchmark lock, `sh corpora/applications/packed.sh measure build/corpora corpora/applications/run.mjs ../json-as/assembly/__benches__/payloads/twitter.min.json`. [V8 vs previous fallback](results/hub-packedcohort-node-cohort-packed-control-forward.jsonl), [JSC vs previous fallback](results/hub-packedcohort-bun-cohort-packed-control-forward.jsonl).

The slowest scalar kernel in that comparison was complex conjugation, which constructs a sign-bit mask inside its loop. The transform now feeds integer lane constructors directly into packed operations when their operands are constants or typed scalar parameters. For complex conjugation this raised throughput **161× on V8 and 132× on JavaScriptCore**, reaching **0.73× and 0.68× plain native SIMD**. Across all 24 this added 1.26× / 1.23× over the previous scalar profile. Pass `ctors` as the final argument to the same measurement script. [V8 vs previous](results/hub-ctorcohort-node-cohort-packed-current-forward.jsonl), [JSC vs previous](results/hub-ctorcohort-bun-cohort-packed-current-forward.jsonl), [V8 vs native](results/hub-ctorcohort-node-index-native-forward.jsonl).

For scalar x64 speed builds (`-O3`, shrink level zero), the transform inlines generated bitmask helpers so constant byte predicates specialize inside text-scanning loops. This improved the full fallback another **1.25× on V8 and 1.15× on JavaScriptCore** over the constructor build. HTTP header delimiter counting gained 1.74× / 1.39× and UTF-8 codepoint counting gained 1.66× / 1.48×. The combined 24-program module grew from 12,436 to 24,316 bytes. Across all 24 the resulting fallback reached **0.18× native SIMD** on both engines. Size-optimized builds retain the compact helpers. Use `AS_SIMD_INLINE_WORDS=0` for compact helpers at any level, or `1` for the all-inline experiment. All-inline slowed full FLAC encoding by up to 8% on JavaScriptCore. Restricting inlining to bitmasks reproduces the earlier faster FLAC binary byte for byte. Pass `masks` to the same cohort timing script. [V8 cohort](results/hub-maskcohort-node-cohort-packed-ctors-forward.jsonl), [JSC cohort](results/hub-maskcohort-bun-cohort-packed-ctors-forward.jsonl), [FLAC all-inline experiment](results/hub-flac-inlined-bun-reused-forward.jsonl).

On the M4 Max the eight-residue CRC rewrite sped up the complete FLAC encoder by **4.52–13.81× on V8 and 3.60–15.72× on JavaScriptCore** over the original encoder, across the three PCM fixtures. Against the hand-striped SIMD checksum, the same encoder reached 1.00–1.04× on V8 and 1.00–1.06× on JavaScriptCore. The portable and ARM64 native SIMD profiles now select this rewrite by default. The build compares their Wasm with the measured binary byte for byte. [M4 V8 vs original](results/arm64-flac-parallel-node-plain-forward.jsonl), [M4 JSC vs original](results/arm64-flac-parallel-bun-plain-forward.jsonl), [M4 V8 vs hand SIMD](results/arm64-flac-parallel-node-striped-0-forward.jsonl), [M4 JSC vs hand SIMD](results/arm64-flac-parallel-bun-striped-0-forward.jsonl).

#### Deferred CRC-16 reduction

The striped CRC loop can carry an 18-bit residue in each 32-bit
lane. The next shift by four stays inside the lane, so the loop
can omit its second polynomial reduction. The final merge reduces
the residue before recovering the parity bit. This applies to SIMD
lanes and to the SIMD-free path that packs two lanes per GP word.

Complete FLAC encoder throughput in MiB/s of input PCM, at 32,768
samples and 16 bits per sample. The handwritten SIMD baseline uses
the same encoder with a handwritten striped CRC. V8 and
JavaScriptCore use independent direct pairs against the previous
transform and the handwritten CRC.

| Runtime | Previous SIMD | Deferred SIMD | vs handwritten SIMD | Previous SWAR | Deferred SWAR |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 5,376 | 7,399 (1.38×) | 1.38× | 4,395 | 5,370 (1.22×) |
| JavaScriptCore | 5,361 | 7,314 (1.36×) | 1.35× | 4,563 | 5,583 (1.22×) |
| Wago | 3,774 | 5,220 (1.38×) | 1.35× | 2,765 | 3,300 (1.19×) |

The 12-bit frames gained 23–26% in SIMD and 12–13% in SWAR at
32,768 samples. All three ARM64 runtime profiles select the
deferred reduction. Use `AS_SIMD_CRC_LAZY=0` to restore the previous
schedule or replay earlier FLAC captures. The build checks that
the new defaults reproduce the measured binaries. FFmpeg verified
the full-frame outputs, and the recurrence tests include dense
inputs, arbitrary initial states, and mutable or truncated tables.
Both benchmark batches ran on battery with background VM and
indexing activity. [Raw samples and module hashes](flac/crc-lazy-results).

```sh
npm run build:transform
root=build/flac-pack-crc
sh corpora/flac/build-crc-lazy.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner"
export AS_SIMD_HALFWORD_SUITE=flac-pack-crc
atock -t bench -d 'as-simd: deferred FLAC CRC' -e 4m -- sh -ec '
  for bits in 12 16; do
    sh corpora/dot/measure-halfword.sh arm64 "$1/pcm-$bits.bin" "$1/results-$bits" "$1/wago-runner/wago" 4000 65536
  done
' sh "$root"
for bits in 12 16; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

For sample replay, extract `flac/crc-lazy-results/samples.tar.gz` and
pass its `results-12` or `results-16` directory to the reporter.

#### Mixed SIMD and GP CRC stripes

Two experimental schedules divide each 32-byte CRC group evenly
between one four-lane SIMD accumulator and two packed GP accumulator
pairs. Each register class keeps its own parity. The `gp` schedule
loads and byte-swaps the GP half in integer registers. The `extract`
schedule shuffles that half in SIMD and extracts the two GP words
before reducing them.

Complete 16-bit FLAC encoder throughput in MiB/s at 32,768 samples.
V8 and JavaScriptCore use paired comparisons against the all-SIMD
schedule. Wago uses one rotating comparison for all four modules.

| Runtime | Mixed GP loads | vs all SIMD | Mixed SIMD loads | vs all SIMD | All SWAR |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 7,149 | 1.005× | 7,167 | 1.013× | 5,124 |
| JavaScriptCore | 7,071 | 1.013× | 7,021 | 1.015× | 5,274 |
| Wago | 5,140 | 1.013× | 4,387 | 0.865× | 3,293 |

The GP-load variant approached the all-SIMD encoder at both frame
sizes and sample widths. On Wago it reached 1.56× all SWAR at the
larger 16-bit frame size. Moving the byte shuffle to SIMD and
extracting the GP words cost 10–14% on Wago at that size across the
two sample widths. Smaller differences on V8 and JavaScriptCore
do not establish a throughput improvement. Both schedules remain
opt-in. The host ran on AC with background VM and indexing activity.
The all-SIMD and all-SWAR controls reproduced the shipped modules,
and FFmpeg verified both mixed builds. [Raw samples and reports](flac/crc-mixed-results).

```sh
npm run build:transform
root=build/flac-pack-crc-mixed
export AS_SIMD_FLAC_CRC_EXPERIMENT=mixed AS_SIMD_HALFWORD_SUITE=flac-pack-crc-mixed
sh corpora/flac/build-crc-lazy.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner"
atock -t bench -d 'as-simd: mixed CRC stripes' -e 4m -- sh -ec '
  for bits in 12 16; do
    sh corpora/dot/measure-halfword.sh arm64 "$1/pcm-$bits.bin" "$1/results-$bits" "$1/wago-runner/wago" 4000 65536
  done
' sh "$root"
for bits in 12 16; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

To select a mixed schedule directly, use `AS_SIMD_CRC_MIXED=gp` or
`AS_SIMD_CRC_MIXED=extract`. For replay, extract
`flac/crc-mixed-results/samples.tar.gz` and pass the result directory
for the corresponding sample width to the reporter.

#### One-pass verbatim PCM16 copy and CRC

The transform recognizes the corpus encoder's verified source shape.
It uses the first four samples as a quick probe for a nonzero low
bit, which proves the frame does not have wasted bits. After checking
bounds, overlap, and the mutable CRC table, it computes the checksum
of the nine-byte frame prefix. Each payload vector then feeds the
byte-swapped store and the striped CRC from the same load. Frames
that fail the probe or guard use the existing encoder.

| Runtime | 2,000 samples, previous → fused | 32,768 samples, previous → fused |
| --- | ---: | ---: |
| V8 | 7,053 → 10,080 MiB/s (1.43×) | 7,662 → 11,681 MiB/s (1.52×) |
| JavaScriptCore | 7,280 → 10,429 MiB/s (1.43×) | 7,462 → 11,741 MiB/s (1.57×) |
| Wago | 3,812 → 2,602 MiB/s (0.68×) | 5,455 → 3,297 MiB/s (0.60×) |

ARM64 V8 and JavaScriptCore speed builds select the fused path.
Wago keeps the separate passes. The 12-bit input retains the
original packing path. Its JavaScript comparisons were within 1.3%.
The host was on AC with background VM and indexing activity.

FFmpeg verified decoded PCM, and differential checks cover mutable
CRC tables, overlaps in either direction, late odd samples, and
writes before a trap. The build also checks an alternate checksum
polynomial and compares the automatic binaries with the timed
handwritten builds byte for byte.
[Raw samples, host snapshots, and module hashes](flac/crc-copy-results).

```sh
npm run build:transform
root=build/flac-pack-crc-copy
export AS_SIMD_FLAC_CRC_EXPERIMENT=copy AS_SIMD_HALFWORD_SUITE=flac-pack-crc-copy
sh corpora/flac/build-crc-lazy.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner"
atock -t bench -d 'as-simd: fused FLAC copy and CRC' -e 3m -- sh -ec '
  for bits in 12 16; do
    sh corpora/dot/measure-halfword.sh arm64 "$1/pcm-$bits.bin" "$1/results-$bits" "$1/wago-runner/wago" 4000 65536
  done
' sh "$root"
for bits in 12 16; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

Use `AS_SIMD_FLAC_COPY_CRC=0` to retain separate passes in an ARM64
JavaScript build. For replay, extract `flac/crc-copy-results/samples.tar.gz`
and pass its `results-12` or `results-16` directory to the reporter.

#### Recognizing the encoder by its copy and CRC operations

The transform matches the byte-swapped PCM copy, the CRC-16 table
initialization and recurrence, and the final checksum write. Function and
local names and header field literals can vary. The entry and outlined
schedules also match the header's writes because their guards run before
the header. The inline schedule checks spans after the header and confirms
the live table before fusing.

The results below use an independently renamed encoder with the same
16-bit FLAC format. The control uses the prior transform, which does not
find the renamed encoder. Rates are paired MiB/s of PCM at 32,768 samples.

| Host | Runtime | Prior transform | Structural fusion | Ratio |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 7,233 | 10,956 | 1.51× |
| M4 Max | JavaScriptCore | 7,101 | 11,528 | 1.62× |
| M4 Max | Wago | 5,357 | 3,222 | 0.60× |
| Ryzen 9 5950X | V8 | 5,219 | 10,131 | 1.94× |
| Ryzen 9 5950X | JavaScriptCore | 4,832 | 9,116 | 1.89× |
| Ryzen 9 5950X | Wago | 6,048 | 4,505 | 0.74× |

Explicit x64 V8 and JavaScriptCore speed profiles now select fusion by
default. The Ryzen run gained 26–27% at the 256-sample cutoff and
remained within 4.2% on the 12-bit fallback at the two larger sizes.
Wago retains the two-pass default. The JavaScript defaults were checked
byte for byte against the timed modules. The original ARM64 builds and
SIMD-free builds matched the previous transform.
[ARM64 receipts](flac/crc-copy-structure-results/arm64.tar.gz),
[Ryzen receipts, including the cutoff and 12-bit fallback](flac/crc-copy-structure-results/x64.tar.gz).

```sh
arch=arm64
root=build/flac-pack-crc-copy
mkdir -p build/crc-prior
git archive 3f69f078 assembly transform/lib transform/package.json | tar -xf - -C build/crc-prior
atock -t build -- npm run build:transform
atock -t build -- sh corpora/flac/build-copy-structure.sh "$arch" ./build/crc-prior/transform/lib/index.js
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner"
AS_SIMD_HALFWORD_SUITE=flac-pack-crc-copy atock -t bench -d 'as-simd: renamed FLAC copy and CRC' -e 2m -- \
  sh corpora/dot/measure-halfword.sh "$arch" "$root/pcm-16.bin" "$root/results" "$root/wago-runner/wago" 4000 65536
node corpora/stream-cursors/report-tiles.mjs "$root/pcm-16.bin" "$root/results"
```

The receipt profile named `hand` is the automatically fused module.
Use `arch=x64` for Ryzen. The cutoff comparison passes `512 1024`
as the size arguments. The fallback comparison uses PCM from
`samples(wav, 32768, 4)` in [the fixture generator](flac/input.mjs).

#### GP words and deferred stores for the one-pass encoder

The `AS_SIMD_FLAC_COPY_CRC=words` schedule loads four GP words per
group, reuses them for endian conversion and the CRC, and retains
two residues per word. The `late` schedule keeps the SIMD CRC and
issues the stores after updating both vector residues. The same
guards and CRC table validation apply to both schedules.

Complete 16-bit encoding at 32,768 samples, in MiB/s. The V8 and
JavaScriptCore candidates were paired independently with the
two-pass control. Wago ran all four builds in one rotation.

| Runtime | Fused SIMD | Fused GP words | Fused SIMD, deferred stores |
| --- | ---: | ---: | ---: |
| V8 | 11,535 | 9,718 | 11,576 |
| JavaScriptCore | 11,668 | 9,924 | 11,526 |
| Wago | 3,255 | 5,918 | 3,194 |

On Wago, GP words gained 8.9% over the 5,436 MiB/s two-pass
control at the larger 16-bit size and 0.9% at 2,000 samples.
The same module lost about 10% on the 12-bit frame at both sizes,
even though the packed frame used the fallback. Wago retains its
two-pass default. The deferred-store schedule improved neither
JavaScript runtime consistently, so each keeps the original SIMD
schedule. The control binaries reproduced the earlier capture
byte for byte. FFmpeg and the overlap, table-mutation and trap
checks passed for both candidates. The machine was on AC with
background indexing and VM activity.
[Raw samples and module hashes](flac/crc-copy-schedule-results).

Repeat the one-pass comparison above with
`AS_SIMD_FLAC_CRC_EXPERIMENT=copy-schedule`,
`AS_SIMD_HALFWORD_SUITE=flac-pack-crc-copy-schedule`, and
`root=build/flac-pack-crc-copy-schedule`. The report can replay the
archive by passing the extracted result directory for each sample width.

#### Outlining the fused encoder on Wago

The `AS_SIMD_FLAC_COPY_CRC=split` schedule generates separate functions
for the fused encoder and its fallback. The `entry` schedule leaves the
original encoder in place and calls the fused helper after checking the
sample layout, memory spans, and CRC table. It checks the sample layout
before calculating the full spans. Both schedules preserve the original
encoder for overlapping spans, mutated tables, and other layouts.

Wago complete-frame rates on M4 Max, in MiB/s of source PCM. The four
builds ran in the same forward and reverse rotations for the entry
experiment. The ratios use the two-pass control from that capture.

| Sample width | Samples | Two pass | Inline GP | Split functions | Entry guard | Entry vs. two pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 12 bit | 2,000 | 3,417 | 3,061 | 3,195 | 3,237 | 0.947× |
| 12 bit | 32,768 | 4,630 | 4,180 | 4,537 | 4,548 | 0.982× |
| 16 bit | 2,000 | 3,783 | 3,840 | 4,112 | 4,091 | 1.081× |
| 16 bit | 32,768 | 5,363 | 5,873 | 6,349 | 6,455 | 1.204× |

Both outline schedules remain opt-in because short 12-bit frames
lost about 5%. In the separate split experiment, the long 16-bit
case reached 6,437 MiB/s on Wago, 19.4% above the two-pass control.
That split reached 9,846 MiB/s on V8 and 9,902 MiB/s on JavaScriptCore.
The fused SIMD default for those engines was faster in the earlier
capture. Full frames decoded correctly with FFmpeg. The differential
checks also covered cold CRC initialization, table mutation, aliasing,
and trap boundaries. Both captures ran on AC with background work
including a virtual machine.
[Raw samples, host snapshots, and module hashes](flac/crc-copy-outline-results).

Rebuild and run the Wago entry comparison with these commands. Use
`copy-split` in place of `copy-entry` for the Wago split comparison.
To replay either archived capture, extract `samples.tar.gz` and pass
the extracted mode and width directory to the reporter.

```sh
npm run build:transform
AS_SIMD_FLAC_CRC_EXPERIMENT=copy-entry AS_SIMD_FLAC_ENGINES=wago \
  sh corpora/flac/build-crc-lazy.sh arm64
root=build/flac-pack-crc-copy-entry
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner"
atock -t bench -d 'as-simd: FLAC entry guard' -e 2m -- sh -ec '
  root=$1
  for bits in 12 16; do
    out="$root/results-$bits"
    mkdir -p "$out"
    for size in 4000 65536; do
      for order in forward reverse; do
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$root/wago-runner/wago" "$root/arm64/wago" \
          "$root/pcm-$bits.bin" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
          flac-pack-crc-copy-entry > "$out/arm64-flac-pack-crc-copy-entry-wago-$order-$size.jsonl"
      done
    done
  done
' sh "$root"
for bits in 12 16; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

#### Packing 12-bit verbatim FLAC samples

The ARM64 transform recognizes the scalar shift-and-store bit writer.
When the samples keep 12 bits and the writer has four pending bits,
the SIMD loop emits eight samples in 12 bytes. A shuffle supplies each
sample pair with the preceding pair's last nibble. Two stores write
exactly 12 bytes, and the scalar loop resumes with its original
accumulator bits. The SIMD path checks that the remaining input and
output spans fit and are disjoint before combining loads or stores.

Rates are complete-frame MiB/s of source PCM with four low sample bits
cleared. Each cell gives plain AssemblyScript / as-simd with packing
disabled / handwritten SIMD packing / automatic packing. All three
as-simd profiles also use the CRC optimization. The plain encoder
uses SIMD for sample analysis and has a byte-at-a-time checksum.

| Runtime | 2,000 samples | 32,768 samples |
| --- | ---: | ---: |
| V8 | 426 / 1,824 / 5,122 / **5,105** | 425 / 1,664 / 5,229 / **5,133** |
| JavaScriptCore | 402 / 1,380 / 5,696 / **5,694** | 389 / 1,355 / 5,498 / **5,591** |
| Wago | 382 / 1,170 / 2,915 / **2,912** | 384 / 1,219 / 3,671 / **3,651** |

Packing added **2.49–4.13×** over the prior transform. The automatic
encoder stayed within 2% of handwritten. The capture used an M4 Max
on AC power with a VM and Spotlight indexing active. JavaScript rates
come from independent paired comparisons with a common control.
[Raw samples, rates, and host snapshot](flac/pack12-results/arm64.tar.gz).

All three ARM64 engine profiles select the transform at `-O3`.
Use `AS_SIMD_PACKED_SAMPLES=0` to isolate it. The build compares
complete files against FFmpeg decoding and checks the bit writer's live
accumulator, unaligned spans, overlap, and writes before a trap.

```sh
npm run build:transform
root=build/flac-pack12
sh corpora/flac/pack12.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
AS_SIMD_HALFWORD_SUITE=flac-pack12 atock -t bench -d 'as-simd: 12-bit FLAC frame throughput' -e 3m -- \
  sh corpora/dot/measure-halfword.sh arm64 "$root/pcm.bin" "$root/results" "$root/runner/wago" 4000 65536
node corpora/stream-cursors/report-tiles.mjs "$root/pcm.bin" "$root/results"
```

For archive replay, extract the archive into `"$root"` after building
the Wasm modules and run the reporter on its `results` directory.

#### Eight-, ten-, and fourteen-bit FLAC packing

The same bit-writer transform now also recognizes the pending-bit
phases for 8-, 10-, and 14-bit samples. For 8 bits it shuffles the high
bytes into one eight-byte store. For 10 and 14 bits it packs four
samples per 64-bit lane, carries the final sample's trailing bits into
the next lane, and emits exactly 10 or 14 bytes. The guards and
scalar remainder preserve the full accumulator and the order of
memory effects when spans overlap or can trap.

Rates are complete 32,768-sample frame MiB/s of source PCM on M4 Max.
Each arrow compares the **12-bit-only optimizer** with the expanded
optimizer. Both builds include the same optimized CRC.

| Sample width | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 8 | 2,269 → **8,367** (3.69×) | 1,633 → **8,556** (5.24×) | 1,477 → **5,804** (3.93×) |
| 10 | 2,110 → **4,568** (2.17×) | 1,419 → **5,211** (3.67×) | 1,216 → **3,425** (2.82×) |
| 12 | 5,319 → **5,323** | 5,842 → **5,870** | 3,824 → **3,791** |
| 14 | 1,700 → **3,899** (2.29×) | 1,194 → **4,418** (3.70×) | 1,083 → **2,832** (2.62×) |

The 12-bit cases stayed within 1.3% at both frame sizes.
The complete Wasm encoder grew by about 1.1 KiB. The capture was on AC
with a VM and Spotlight indexing active. The archive includes plain
AssemblyScript rates, both timing orders, and the smaller 2,000-sample
frames. [Raw samples and host snapshot](flac/pack12-results/arm64-even.tar.gz).

The ARM64 V8, JavaScriptCore, and Wago profiles select the expanded
pass at `-O3`. Set `AS_SIMD_PACKED_SAMPLES=1` for the earlier 12-bit-only
schedule or `0` to disable it. FFmpeg verified all three added widths.
The standalone bit-writer fixture checks them with unaligned and
overlapping spans and with a trap after partial output.

```sh
npm run build:transform
root=build/flac-pack-even
sh corpora/flac/pack12.sh arm64 even
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
AS_SIMD_HALFWORD_SUITE=flac-pack-even atock -t bench -d 'as-simd: even-width FLAC frame throughput' -e 3m -- sh -ec '
    for bits in 8 10 12 14; do
      sh corpora/dot/measure-halfword.sh arm64 "$1/pcm-$bits.bin" "$1/results-$bits" "$1/runner/wago" 4000 65536
    done
  ' sh "$root"
for bits in 8 10 12 14; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

#### Packing 8–15-bit FLAC samples without SIMD

The SIMD-free transform recognizes the same bit writer and emits
two 64-bit loads per eight samples. It groups source bits by shift
distance so each mask and shift can move bits from several samples
directly into little-endian store order. For odd widths the two
four-sample halves use different pending-bit phases. The scalar
remainder resumes with the original 32-bit accumulator and the
original number of pending bits.

Complete 32,768-sample frames on M4 Max gained **12–28%** over the
same SIMD-free build with the packing pass disabled. Selected rates
below are MiB/s of input, measured as previous → new SIMD-free
throughput.

| Width | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 8 | 610 → **736** | 514 → **656** | 468 → **594** |
| 12 | 426 → **506** | 372 → **439** | 343 → **415** |
| 15 | 350 → **414** | 297 → **350** | 289 → **338** |

With access to SIMD, the existing encoder ran 2.5–13.5× as fast
as the new scalar build, depending on width and engine. The
SIMD-free encoder still carries boxed vectors through sample analysis.
The packing rule adds about 3.7 KiB to the measured V8 module.
The machine was on AC with a VM, Docker, and Spotlight active.
[All eight widths, SIMD comparisons, and host snapshot](flac/pack12-results/arm64-words.tar.gz).

The ARM64 V8, JavaScriptCore, and Wago speed profiles select this
rule when SIMD is disabled. Use `AS_SIMD_PACKED_SAMPLES=0` to isolate
it. The build validates the fallback binaries with SIMD features
disabled, verifies complete files with FFmpeg, and checks the scalar
bit writer across all eight widths for exact accumulator state,
overlap, and partial writes before traps.

```sh
npm run build:transform
root=build/flac-pack-words
sh corpora/flac/pack12.sh arm64 words
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
AS_SIMD_HALFWORD_SUITE=flac-pack-words atock -t bench -d 'as-simd: integer FLAC packing throughput' -e 4m -- sh -ec '
    for bits in 8 9 10 11 12 13 14 15; do
      sh corpora/dot/measure-halfword.sh arm64 "$1/pcm-$bits.bin" "$1/results-$bits" "$1/runner/wago" 65536
    done
  ' sh "$root"
for bits in 8 9 10 11 12 13 14 15; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

#### Integer sample analysis and CRC in the SIMD-free FLAC encoder

Horizontal AND, OR, and XOR helpers can consume a pair of integers
directly from a vector load. The transform keeps the load at its
original evaluation point and drops the vector object when all of
its uses can consume the two words. In the FLAC encoder this
removes the boxed load from the wasted-bit analysis loop. The ARM64
SIMD-free speed profiles also use the packed CRC-16 pass to process
the frame checksum in eight independent residues.

These rates are MiB/s of source PCM for 32,768-sample frames on M4
Max. Each cell gives the previous SIMD-free encoder → the new
SIMD-free encoder, with both the reduction and CRC enabled.

| Width | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 8 | 691 → **5,475** | 607 → **5,686** | 579 → **3,793** |
| 12 | 470 → **3,537** | 416 → **3,773** | 402 → **2,663** |
| 15 | 387 → **2,907** | 355 → **3,059** | 335 → **2,166** |

The combined profile gained **6.46–9.37×**. Removing the box alone
gained **2–13%** at this frame size. At 8 and 12 bits the combined
SIMD-free profile reached 66–71% of the SIMD optimizer's throughput.
At 15 bits it reached 1.81× on V8, 2.27× on JavaScriptCore, and 2.05×
on Wago. The 15-bit SIMD profile still uses the byte-at-a-time
sample writer. The combined changes grew the measured Wasm by about
2.6 KiB. The host was on AC with a VM, Docker, and indexing active.
[Both sizes, module hashes, and raw samples](flac/pack12-results/arm64-reduce.tar.gz).

The defaults match the measured ARM64 binaries byte for byte.
Use `AS_SIMD_WORD_REDUCTION_LOADS=0` or `AS_SIMD_CRC_FOLD=0` to
isolate each pass. The standalone reductions test exact signed
results, memory writes between the load and reduction, shadowing,
and traps. The CRC test covers every mutable table entry, truncated
tables, unaligned buffers, and the accumulator's upper bits.

```sh
npm run build:transform
root=build/flac-word-reduce
sh corpora/flac/pack12.sh arm64 reduce
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
AS_SIMD_HALFWORD_SUITE=flac-word-reduce atock -t bench -d 'as-simd: FLAC packed reduction throughput' -e 3m -- sh -ec '
    for bits in 8 12 15; do
      sh corpora/dot/measure-halfword.sh arm64 "$1/pcm-$bits.bin" "$1/results-$bits" "$1/runner/wago" 4000 65536
    done
  ' sh "$root"
for bits in 8 12 15; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

#### Odd-width FLAC sample packing

The SIMD packer now handles 9-, 11-, 13-, and 15-bit samples.
Each 64-bit lane packs four samples. With odd widths the lanes
finish with pending-bit counts four apart, so one lane drops
an additional nibble before their bytes are joined. The scalar
remainder receives the same accumulator and pending-bit count
as the original writer.

These rates are complete 32,768-sample frame MiB/s of input PCM
on M4 Max. Each arrow gives the previous SIMD optimizer and the
selected schedule, using paired inputs and complete encodes.

| Width | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 9 | 2,188 → **4,528** (2.07×) | 1,787 → **5,312** (2.97×) | 1,305 → **3,030** (2.32×) |
| 11 | 1,928 → **4,090** (2.12×) | 1,582 → **4,746** (3.00×) | 1,175 → **2,736** (2.33×) |
| 13 | 1,780 → **3,877** (2.18×) | 1,356 → **4,414** (3.26×) | 1,123 → **2,551** (2.27×) |
| 15 | 1,591 → **3,584** (2.25×) | 1,366 → **4,014** (2.94×) | 1,077 → **2,319** (2.15×) |

V8 and JavaScriptCore select SIMD packing with GP tail stores.
Relative to vector lane stores, the mixed schedule's paired
speedup was about 1–4% higher for 13- and 15-bit samples. Wago
uses vector lane stores, with the two schedules within 1% on all
four odd widths. The existing even widths stayed within 1.1% of
their previous rates. The updated V8 module grew by about 1.9 KiB.
The host ran on AC with a VM, Docker, and indexing active.
[All eight widths, integer-only comparisons, and raw samples](flac/pack12-results/arm64-all.tar.gz).

Use `AS_SIMD_PACKED_SAMPLES=all` for vector lane stores,
`all-gp` for GP tail stores, or `even` for the previous SIMD
profile. Both new schedules passed complete-frame FFmpeg
round trips, exact live-accumulator checks, and overlap and trap tests.

```sh
npm run build:transform
root=build/flac-pack-all
sh corpora/flac/pack12.sh arm64 all
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
AS_SIMD_HALFWORD_SUITE=flac-pack-all atock -t bench -d 'as-simd: odd-width FLAC packing' -e 4m -- sh -ec '
    for bits in 8 9 10 11 12 13 14 15; do
      sh corpora/dot/measure-halfword.sh arm64 "$1/pcm-$bits.bin" "$1/results-$bits" "$1/runner/wago" 65536
    done
  ' sh "$root"
for bits in 8 9 10 11 12 13 14 15; do
  node corpora/stream-cursors/report-tiles.mjs "$root/pcm-$bits.bin" "$root/results-$bits"
done
```

### Encoding zlib stored blocks

The complete zlib encoder copies input into DEFLATE stored blocks with ordinary AssemblyScript SIMD, computes Adler-32 and writes the trailer. The x64 transform recognizes the byte loop `a += load<u8>(p); b += a`. For each group of 16 bytes it computes a sum and a weighted sum in parallel SIMD lanes. At the end it combines them with the incoming scalar accumulators and handles the trailing bytes. The rule accepts arbitrary 32-bit seeds and respects wrapping arithmetic. [Encoder and handwritten SIMD implementation](zlib/encode.ts), [transform](../transform/src/weighted-sum.ts).

At 64 KiB of Twitter JSON on the Ryzen 7 7800X3D, the complete transformed encoder reached **2.53× plain ASC and 1.05× handwritten SIMD on V8**, and **2.61× and 1.04× on JavaScriptCore**. Disabling only the weighted sum rule cost 2.60× and 2.63× respectively. These timings include the copy, framing and checksum. Build with `npm run build:transform && sh corpora/zlib/build.sh`. The build inflates 15 stream sizes with Node's independent zlib decoder and checks the x64 default against the measured module. Under the timing lock run `sh corpora/zlib/measure.sh build/corpora/zlib corpora/applications/run.mjs ../json-as/assembly/__benches__/payloads/twitter.min.json hub`. [V8 vs plain](results/hub-zlib-node-plain-forward.jsonl), [V8 vs hand](results/hub-zlib-node-hand-forward.jsonl), [JSC vs plain](results/hub-zlib-bun-plain-forward.jsonl), [JSC vs hand](results/hub-zlib-bun-hand-forward.jsonl).

The mixed implementation moves the byte sum and running prefix into GP registers. Each 64-bit word reduces eight bytes with SWAR while SIMD handles the weighted dot products. Across the complete 64 KiB stream it reached **0.76× the handwritten SIMD schedule** in both engines. A second vector schedule shares adjacent-byte totals between the two calculations, gaining 1.05× over the handwritten version on V8 and matching it on JavaScriptCore. The automatic schedule remained fastest. Pass `mixed` or `pairs` as the last measurement argument. [Mixed V8](results/hub-zlibmixed-node-hand-forward.jsonl), [mixed JSC](results/hub-zlibmixed-bun-hand-forward.jsonl), [pair sums vs auto](results/hub-zlibpairs-node-auto-forward.jsonl).

On the M4 Max the same transformed encoder reached 3.57× plain ASC and 1.03× handwritten SIMD on V8. JavaScriptCore reached 3.62× and 1.00×. Both module orders ran on AC power. The portable and explicit ARM64 native SIMD builds now enable the weighted checksum by default. [M4 V8](results/arm64-zlib-node-plain-forward.jsonl), [M4 JavaScriptCore](results/arm64-zlib-bun-plain-forward.jsonl).

Ryzen V8 generated six 64-bit integer multiplies and six vector multiply-adds in the mixed checksum function, including the unrolled code. Both kinds of arithmetic survived compilation even though that schedule decreased throughput. [Native instruction counts](results/hub-weighted-code.json).

Without SIMD the x64 transform uses eight-byte GP words. It adds neighboring bytes in 16-bit fields, then uses separate constant multipliers to recover the ordinary and position-weighted sums. The complete fallback encoder reached 1.07× (V8) / 1.11× (JavaScriptCore) over the preceding scalar build and 1.02× / 1.03× over handwritten SWAR. The vector copy in this build still allocates temporary boxes. Its full throughput was 0.13× plain native SIMD. Pass `swar` to reproduce the scalar comparison. [V8](results/hub-zlibswar-node-swar-off-forward.jsonl), [JavaScriptCore](results/hub-zlibswar-bun-swar-off-forward.jsonl).

The scalar x64 profile now recognizes a signed or unsigned 32-bit index added to a byte pointer. This lets the original 16-byte copy operate directly on the two GP words without allocating a vector per iteration. The complete zlib encoder reached **12.14× the preceding SWAR fallback and 1.59× plain native SIMD on V8**. JavaScriptCore reached **9.22× and 1.26×**. Against the best transformed native SIMD encoder it ran at 0.62× / 0.48×. The build compares the measured scalar binary against compiling the unchanged source with `AS_SIMD_TARGET=x64 --disable simd --transform ./transform`. The timing mode is `indexed`. [V8 vs prior fallback](results/hub-zlibindexed-node-swar-forward.jsonl), [JSC vs prior fallback](results/hub-zlibindexed-bun-swar-forward.jsonl), [V8 vs plain native SIMD](results/hub-zlibindexed-node-plain-forward.jsonl).

Keeping the fast GP copy identical isolates the effect of packing the checksum. On Ryzen the complete scalar encoder gained **1.64× on V8 and 1.31× on JavaScriptCore** over the byte checksum with that same copy, and **1.23× / 1.19×** over the handwritten eight-byte SWAR checksum. Pass `checksum` to the measurement script to run these comparisons. [V8 vs scalar checksum](results/hub-zlibchecksum-node-indexed-off-forward.jsonl), [JSC vs scalar checksum](results/hub-zlibchecksum-bun-indexed-off-forward.jsonl), [V8 vs handwritten SWAR](results/hub-zlibchecksum-node-indexed-hand-forward.jsonl), [JSC vs handwritten SWAR](results/hub-zlibchecksum-bun-indexed-hand-forward.jsonl).

A handwritten fused pass copies each 16-byte load directly to the output while the same register feeds the Adler-32 calculation. On Ryzen this gained **1.23× over the automatic two-pass encoder on V8 and 1.31× on JavaScriptCore**, and 1.29× / 1.39× over the handwritten two-pass encoder. The experiment checks disjointness and bounds before fusion, preserving the original order of writes for overlapping ranges and traps. Build with `sh corpora/zlib/fused.sh` after the main zlib build and pass `fused` to the timing script. [Source](zlib/fused.ts), [V8 vs automatic](results/hub-zlibfused-node-auto-forward.jsonl), [JSC vs automatic](results/hub-zlibfused-bun-auto-forward.jsonl).

A bulk-copy experiment recognized `while (size - i >= 16)` and replaced complete in-bounds records with `memory.copy` after checking overlap. The complete encoder fell to **0.38× the automatic two-pass schedule on Ryzen/V8 and 0.37× on JavaScriptCore**. This experiment requires `AS_SIMD_BYTE_INDEX_BULK=1`. Rebuild it with the fused comparison script and select `bulk` for measurement. [V8](results/hub-zlibbulk-node-auto-forward.jsonl), [JavaScriptCore](results/hub-zlibbulk-bun-auto-forward.jsonl).

On the M4 Max the same scalar encoder reached **2.88× the byte checksum on V8 and 2.82× on JavaScriptCore** with the GP copy held constant. It reached **1.07× / 1.11× handwritten SWAR** and **2.83× / 2.29× the original native SIMD encoder**, whose checksum is scalar. Both portable and ARM64 SIMD-free builds now use packed weighted sums and indexed GP copies by default. The build checks both against the measured Wasm byte for byte. [M4 V8 vs byte checksum](results/arm64-zlibchecksum-node-indexed-off-forward.jsonl), [M4 JSC vs byte checksum](results/arm64-zlibchecksum-bun-indexed-off-forward.jsonl), [M4 V8 vs handwritten](results/arm64-zlibchecksum-node-indexed-hand-forward.jsonl), [M4 JSC vs handwritten](results/arm64-zlibchecksum-bun-indexed-hand-forward.jsonl).

### Automatic copy and checksum fusion

The [grouped Adler measurements](zlib) compare two- and four-slice SIMD
loops with GP and mixed schedules in the complete zlib encoder.

When an ordinary vector copy and byte tail precede a chunked weighted checksum of the source, the transform can feed each vector load to the store and both reductions. Before moving any writes it checks that both spans fit, the source end fits in a memory32 pointer, and the buffers are disjoint. Overlapping or trapping spans retain the original two-pass order. The rule recognizes callable and inlined checksum helpers. The plain encoder and the transformed encoder compile from the same source.

| 64 KiB zlib encoder | vs plain ASC | vs previous automatic two-pass | vs handwritten one-pass |
|---|---:|---:|---:|
| Ryzen 7 7800X3D, V8 | 3.14× | 1.22× | 0.999× |
| Ryzen 7 7800X3D, JavaScriptCore | 3.52× | 1.34× | 1.020× |
| M4 Max, V8 | 4.41× | 1.24× | 1.015× |
| M4 Max, JavaScriptCore | 5.15× | 1.45× | 1.003× |

The plain ASC encoder uses SIMD for the copy and a scalar checksum. The transform and the handwritten fused encoder use SIMD in both. These are geometric means of paired median throughput ratios with both module orders. Build with `npm run build:transform && sh corpora/zlib/build.sh && sh corpora/zlib/fused.sh`. Run the measurement script under the shared host lock with `auto-fused` as the final argument. The portable, x64 and ARM64 native defaults reproduce the timed module byte for byte. Set `AS_SIMD_COPY_CHECKSUM=0` to isolate the fusion. [Ryzen V8](results/hub-zlibautofused-node-auto-forward.jsonl), [Ryzen JSC](results/hub-zlibautofused-bun-fused-forward.jsonl), [M4 V8](results/arm64-zlibautofused-node-fused-forward.jsonl), [M4 JSC](results/arm64-zlibautofused-bun-auto-forward.jsonl).

### Counting several SWAR byte masks without packing

The experimental scalar profile `AS_SIMD_SPARSE_COUNTS=1` keeps sign bits in their original bytes while combining masks with AND, OR and XOR. A final 64-bit popcount counts the selected bits. With block handling disabled, an extra Binaryen optimization stage exposes five matching expressions in the applications module. Running the same rule after the compiler has emitted Wasm exposes eleven. The latter removes the multiply and shift used to gather each byte mask before counting.

On the Ryzen 7 7800X3D, the transform option improved geometric mean throughput over the existing SIMD-free x64 profile by 1.05× on V8 and 1.06× on JavaScriptCore across the eleven text scanners. Applying the rule to the emitted module improved those scanners by 1.14× and 1.15× respectively, or 1.06× and 1.07× across all 24 applications. Each comparison used 64 KiB inputs, nine paired samples, and two processes with opposite module orders. The option remains experimental because the extra compiler stage can change unrelated code. [Transform V8](results/hub-sparsedirect-node-forward.jsonl), [transform JSC](results/hub-sparsedirect-bun-forward.jsonl), [post-emission V8](results/hub-sparse-node-forward.jsonl), [post-emission JSC](results/hub-sparse-bun-forward.jsonl).

```sh
npm run build:transform
mkdir -p build/corpora
sh corpora/applications/packed.sh build
AS_SIMD_TARGET=x64 AS_SIMD_WORD_BYTE_COUNTS=0 AS_SIMD_SPARSE_COUNTS=1 AS_SIMD_SPARSE_BLOCKS=0 node_modules/.bin/asc corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform -o build/corpora/sparse-direct.wasm
node corpora/applications/sparse-counts.mjs build/corpora/cohort-packed-masks.wasm build/corpora/cohort-sparse.wasm
node corpora/check.mjs build/corpora/cohort-packed-masks.wasm build/corpora/cohort-sparse.wasm build/corpora/sparse-direct.wasm
```

For timing, pass the two modules to `corpora/applications/run.mjs` followed by the pinned Twitter payload and `65536 2097152`. Exchange the module arguments for the reverse order.

The transform now handles unnamed Wasm blocks that perform work before returning a byte mask. It keeps the preceding statements in order and rewrites the final mask expression. This exposes all eleven scanners before emission with one optimization stage. On Ryzen the eleven scanners reached **1.14× the existing SIMD-free x64 profile on V8 and 1.15× on JavaScriptCore**. Against the earlier five-scanner rewrite, they reached 1.09× and 1.08×. Across all 24 applications, enabling sparse counts with block support reached 1.06× and 1.07× the existing profile. [V8 forward](results/hub-sparseblocks-node-cohort-packed-masks-forward.jsonl), [V8 reverse](results/hub-sparseblocks-node-cohort-packed-masks-reverse.jsonl), [JavaScriptCore forward](results/hub-sparseblocks-bun-cohort-packed-masks-forward.jsonl), [JavaScriptCore reverse](results/hub-sparseblocks-bun-cohort-packed-masks-reverse.jsonl).

After building the packed applications above, run `sh corpora/applications/sparse-blocks.sh build`. Under the host lock, `sh corpora/applications/sparse-blocks.sh measure build/corpora corpora/applications/run.mjs build/twitter.min.json` tests both baseline modules and both argument orders in Node and Bun.

### Fusing rounded fixed-point audio multiplication

A signed Q15 PCM window multiplies each 16-bit sample by a 16-bit gain, adds 16384, shifts right by 15 and clamps to the signed 16-bit range. The transform recognizes both signed widening multiplies and multiplication of sign-extended inputs. It emits `i16x8.q15mulr_sat_s` for all eight lanes directly from ordinary SIMD source. The mixer adds the windowed result to an existing PCM stream with saturation.

| 64 KiB throughput vs identical source with plain ASC | Ryzen V8 | Ryzen JavaScriptCore | M4 Max V8 | M4 Max JavaScriptCore |
|---|---:|---:|---:|---:|
| Apply window | 2.22× | 1.89× | 1.73× | 1.75× |
| Mix into destination | 1.98× | 1.74× | 1.16× | 1.14× |

On Ryzen, isolating the Q15 rule gave 1.60× / 1.63× for the window and 1.53× / 1.54× for the mix on V8 / JavaScriptCore. Against handwritten Q15 compiled with plain ASC, the automatic x64 build reached 1.24× / 1.26× for the window and 1.15× / 1.20× for the mix. With the same transform and target, the handwritten and automatically fused modules are byte-identical. The portable build also matches the plain handwritten module byte-for-byte. Each ratio combines paired medians from two processes with reversed module order. The M4 ran on battery under the host power-saving policy. [Ryzen V8](results/hub-q15-node-plain-forward.jsonl), [Ryzen JavaScriptCore](results/hub-q15-bun-plain-forward.jsonl), [M4 V8](results/arm64-q15-node-plain-forward.jsonl), [M4 JavaScriptCore](results/arm64-q15-bun-plain-forward.jsonl), [handwritten V8](results/hub-q15-node-hand-plain-forward.jsonl), [handwritten JavaScriptCore](results/hub-q15-bun-hand-plain-forward.jsonl).

Run `npm run build:transform && sh corpora/q15/build.sh` to build the programs and check all signed 16-bit sample values against a scalar oracle at twelve gains. To repeat timings under the host lock, run `sh corpora/q15/measure.sh build/corpora/q15 corpora/applications/run.mjs build/twitter.min.json hub x64` on Ryzen or use `arm64 portable` on M4. [AssemblyScript programs](q15/index.ts).

The experimental `AS_SIMD_SPARSE_COUNTS=local` profile searches for multiple byte-mask gathers feeding a popcount. It optimizes a copy of each candidate function first and applies the extra passes to the original only when the sparse rewrite matches. Cleanup then removes full-byte mask expansions whose high bits are the only observable result.

On Ryzen this reached **1.24× on V8 and 1.25× on JavaScriptCore** across the eleven text scanners versus the existing SIMD-free x64 profile. Across all 24 programs the gains were 1.10× and 1.11×. On the M4, with identical mask inlining on both sides, the scanner gains were 1.07× and 1.28× respectively. The optimization remains opt-in. Build with `sh corpora/applications/sparse-local.sh build` after the packed and sparse-blocks builds. The script's `measure` mode accepts the corpus build directory, application runner, pinned Twitter payload, host label, and target (`hub x64` or `arm64 masks`). [Ryzen V8](results/hub-sparselocal-node-sparse-x64-off-forward.jsonl), [Ryzen JavaScriptCore](results/hub-sparselocal-bun-sparse-x64-off-forward.jsonl), [M4 V8](results/arm64-sparselocal-node-sparse-masks-off-forward.jsonl), [M4 JavaScriptCore](results/arm64-sparselocal-bun-sparse-masks-off-forward.jsonl).
