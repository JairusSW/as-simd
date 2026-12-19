# Selective packed-byte gate on AMD64

The default optimized SIMD-free build now admits an adaptive word gate when a
byte set varies in at most four bit positions. This is a structural rule over
the set; it does not inspect function names or source files. The gate's sampled
block loop still chooses the exact count when matches are common. Explicit
`AS_SIMD_WORD_BYTE_GATE=0` disables it.

In the 24-program application corpus, this rule changes only `dnaCanonical`.
The other 23 exported function bodies are byte identical to the prior default.
The native SIMD-enabled build is entirely byte identical with and without this
default. The generic application checker passed on all 24 kernels. The focused
checker additionally passed at 127/128/129 and 1023/1024/1025 blocks, on
sparse, dense, and all-byte inputs, and at the memory edge including an
out-of-bounds trap.

AMD Ryzen 9 5950X, 1 MiB buffer, 32 MiB per sample, nine paired samples in
each order, pinned Twitter JSON input. Ratios compare the new default to the
previous default SIMD-free build; larger is faster.

| Engine | Forward | Reverse |
| --- | ---: | ---: |
| V8 14.6 | 2.106× | 2.092× |
| JavaScriptCore shell | 1.514× | 1.512× |
| Wago `227dfd64` | 1.483× | 1.519× |

On an all-`A` 1 MiB input, the corresponding ratios were V8 1.093×/1.083×,
JavaScriptCore 0.990×/0.983×, and Wago 0.962×/1.056×. These are the cost of
the sampled dispatch on a dense input. The pinned JSON input contained 0.31%
DNA bytes. The new Wago SIMD-free result is still only about 0.60× stock SIMD
for this kernel, so this result does not meet the 1.5× stock-SIMD project goal.

The 108 KiB [capture](selective-byte-gate-x64-20261219.tar.gz) stores exact
modules, both inputs, engine receipts in both orders, and SHA-256 hashes. To
verify the archived result:

```sh
mkdir -p build/selective-gate-capture
tar -xzf corpora/swar-byte-counts/selective-byte-gate-x64-20261219.tar.gz -C build/selective-gate-capture
node corpora/swar-byte-counts/report-selective-gate.mjs build/selective-gate-capture
node corpora/swar-byte-counts/check-selective-gate.mjs \
  build/selective-gate-capture/default.wasm \
  build/selective-gate-capture/selective.wasm \
  build/selective-gate-capture/native-base.wasm
```

To rebuild the pair from source after `npm ci` and `npm run build:transform`,
use the same `asc` invocation for both modules, with the byte gate disabled
only on the control:

```sh
mkdir -p build/selective-gate
AS_SIMD_TARGET=x64 AS_SIMD_WORD_BYTE_GATE=0 node_modules/.bin/asc \
  corpora/applications/index.ts --config none --disable simd -O3 \
  --exportRuntime --transform ./transform -o build/selective-gate/control.wasm
AS_SIMD_TARGET=x64 node_modules/.bin/asc \
  corpora/applications/index.ts --config none --disable simd -O3 \
  --exportRuntime --transform ./transform -o build/selective-gate/default.wasm
node corpora/check.mjs build/selective-gate/control.wasm build/selective-gate/default.wasm
node corpora/swar-byte-counts/check-selective-gate.mjs \
  build/selective-gate/control.wasm build/selective-gate/default.wasm
```
