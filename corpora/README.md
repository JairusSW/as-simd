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
