# AssemblyScript SIMD corpus

Run `sh corpora/build.sh` from a checkout with npm dependencies installed. The build produces plain SIMD, ARM64 mask-fused SIMD, and scalar fallback modules in `build/corpora/`. Both SIMD configurations use the same compiler and optimization level.

The applications module exports 24 kernels. The input classifier kernels return counts. The image, audio, bitmap and numeric kernels write output spans. The separate handwritten JSON scanner unrolls four blocks and skips mask extraction when a group contains no escapes.

For a paired throughput run, supply a JSON payload file and acquire the machine's shared timing lock. On the local Mac, for example,

```sh
python3 ~/benchmark-lock.py --wait --owner "as-simd: corpus" -- node corpora/applications/run.mjs build/corpora/index-native.wasm build/corpora/index-arm64.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json
```

Each JSON line records per-round baseline and candidate milliseconds and the median paired throughput ratio. The harness checks return values and output buffers before timing. The payload supplies bytes for these kernel experiments. A full parser or transcoder benchmark exercises additional code paths.

For the handwritten comparison use `node corpora/json-scan/run.mjs build/corpora/index-arm64.wasm build/corpora/hand-native.wasm` under the timing lock. This runner uses a deterministic byte distribution and checks counts against a scalar oracle.

The utf-as adapter compiles the actual conversion kernels from a sibling checkout. The initial run used utf-as revision `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. Set `UTF_AS_DIR` to use another path. Run `sh corpora/utf-as/build.sh`, then run `node corpora/utf-as/run.mjs build/corpora/utf-native.wasm build/corpora/utf-arm64.wasm` under the host lock. The runner checks both transfer lengths and every output byte against Node's UTF encoders.

The json-as adapter imports the library from a sibling `json-as` checkout. Run `sh corpora/json-as/build.sh` and compare e.g. `node corpora/json-as/run.mjs build/corpora/json-native.wasm build/corpora/json-x64.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json` under the timing lock. It runs strict validation and quotes the whole input as a JSON string, checking the latter against JavaScript. Both builds include the json-as transform. The initial checkout revision was `6714ad630d129b00c2d8f9d9964daf49fd88419a`.

The mixed bitmap experiment compares four interleaved scalar and vector blocks to plain SIMD on valid buffers. Use the applications runner with `mixed-native.wasm` and `mixed-bitmap.wasm`. The scalar version issues two separate stores per scalar block. The optimizer preserves full-width stores.

Initial per-round measurements are in `results/`. The 24-kernel runs used the first 64 KiB of the json-as Twitter payload (fixture SHA-256 `584c28f40d3e00dd6aed43b80cec9f8df9e5c2c9967320f9c41c881fd02c4392`) as the beginning of the input buffer. The ARM64 host's coordination document records a power-saving configuration. Hub uses a Ryzen 7 7800X3D. The byte-set, mask, unroll and stride files isolate individual experiments. The stride revision combines pointer updates in the unrolled loop.

For owned model parsing and serialization, run `node corpora/json-as/build-models.mjs twitter` after building the transform. The generator uses the upstream classic workload manifest and model declarations. Omit the model argument to build the whole manifest. Run the following under the host lock for timing, or append `--verify` for correctness alone.

```sh
node corpora/json-as/models.mjs build/corpora/models/twitter-native.wasm build/corpora/models/twitter-portable.wasm ../json-as/assembly/__benches__/payloads/twitter.min.json
```

The upstream Python model oracle checks every field, optional default and wide integer. The runner also requires identical serialized bytes between builds and retains eight owned outputs during measurement.
