# BLAKE3 in blake-as

The fixture wraps the pinned blake-as one-shot hash. Its SIMD entry point processes multiple 1 KiB chunks in parallel. The library also has a handwritten SWAR entry point. The two as-simd fallback profiles force the SIMD source with Wasm SIMD disabled, bypassing the library's normal dispatch to its own SWAR code.

```sh
npm run build:transform
sh corpora/blake3/build.sh /path/to/blake-as
node corpora/blake3/run.mjs build/corpora/blake3 check-polyfill
```

The build verifies all five profiles around block and chunk boundaries and against independent BLAKE3 digests at 64 KiB and 1 MiB. The original timing harness placed input in raw grown memory, which collided with the AssemblyScript heap when the fallback allocated vector objects. Allocating and pinning the buffers through the AssemblyScript runtime fixes the earlier digest mismatches. The archived timings cover the three non-allocating profiles. Pass `all` after the order argument to time the corrected fallback builds too.

| Ryzen 7 7800X3D | Plain SIMD | Upstream SWAR | as-simd optimization of SIMD source |
| --- | ---: | ---: | ---: |
| 64 KiB, V8 | 1.00× | 0.49× | 1.02× |
| 1 MiB, V8 | 1.00× | 0.46× | 0.99× |
| 64 KiB, JavaScriptCore | 1.00× | 1.02× | 1.27× |
| 1 MiB, JavaScriptCore | 1.00× | 1.01× | 1.31× |

Ratios use the geometric mean of the per-process median throughput comparisons with reversed profile order. The measured transform revision was `66fa9ed`, using AssemblyScript 0.28.20. Disabling `AS_SIMD_MIXED_LANES` produced the same optimized SIMD binary byte-for-byte. [V8 forward](../results/hub-blake3-node-forward.jsonl), [V8 reverse](../results/hub-blake3-node-reverse.jsonl), [JavaScriptCore forward](../results/hub-blake3-bun-forward.jsonl), [JavaScriptCore reverse](../results/hub-blake3-bun-reverse.jsonl).

Under the shared host lock, run `node corpora/blake3/run.mjs build/corpora/blake3 forward`. Repeat with `reverse` and with Bun.

## Wago

On Hub's Ryzen 7 7800X3D, Wago revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` produced these throughputs with Go 1.22.2.

| Input | Plain SIMD | Upstream SWAR | as-simd optimized SIMD |
| --- | ---: | ---: | ---: |
| 64 KiB | 2,048 MiB/s | 905 MiB/s (0.44×) | 1,605 MiB/s (0.78×) |
| 1 MiB | 2,201 MiB/s | 906 MiB/s (0.41×) | 1,702 MiB/s (0.77×) |

For the three original profiles, the runner enlarges only the initial memory declaration to reserve the same space as the JavaScript runner. With the optional `all` argument it also runs both SIMD-free fallback profiles and pins their buffers using AssemblyScript runtime exports. Use `check` in place of the order to verify the digests without timing. It records the input Wasm digests before that edit, verifies all three output digests, and times calls after compilation and instantiation. Each process measures nine rounds, rotating the order, and the table combines medians from two processes with reversed profile order. [Forward samples](../results/hub-blake3-wago-forward.jsonl), [reverse samples](../results/hub-blake3-wago-reverse.jsonl).

Build the runner in a temporary Go module with the pinned Wago checkout. Use absolute paths for the checkout, runner, and Wasm directory. Run both sample orders under the host benchmark lock.

```sh
export GOWORK=off
go mod init blake3-wago
go mod edit -require=github.com/wago-org/wago@v0.0.0 -replace=github.com/wago-org/wago=/path/to/wago
cp /path/to/as-simd/corpora/blake3/wago.go .
go build -mod=mod -o blake3-wago .
./blake3-wago /path/to/as-simd/build/corpora/blake3 forward 227dfd64ddb3760ae8547eb69a27da38c6cd8676
./blake3-wago /path/to/as-simd/build/corpora/blake3 reverse 227dfd64ddb3760ae8547eb69a27da38c6cd8676
```

With `AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago`, the transform emits byte-identical Wasm to plain AssemblyScript for this BLAKE3 source. The transform tried the optimization pipeline on a copy and found no specialized rewrites. In pass-by-pass comparisons, disabling the vector rewrites, SWAR rewrites, or loop-constant hoisting left the earlier slower Wasm unchanged. The generic Binaryen exposure and cleanup stages accounted for the code changes. The Wago profile still applies matched rewrites, including automatic copy-and-checksum fusion in the zlib encoder.

```sh
AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago node_modules/.bin/asc build/corpora/blake3/entry.ts \
  --config none --enable bulk-memory --enable simd -O3 --use USE_SWAR=0 \
  --transform ./transform -o build/corpora/blake3/wago-profile.wasm
cmp build/corpora/blake3/plain-simd.wasm build/corpora/blake3/wago-profile.wasm
```
