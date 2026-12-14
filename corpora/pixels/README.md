# Luma expansion

`expand.ts` uses an unsigned widening load and two lane shifts to convert
8-bit luma to 10-bit luma stored as little-endian 16-bit samples.
`hand.ts` uses a hand-written byte shuffle and one lane shift. Both map
each byte `x` to `(x << 2) | (x >> 6)`.

The SIMD-free transform keeps widening, splat, and zero-extending
loads in two `u64` words when their consumers can use that representation.
For this loop it removes four vector allocations per eight samples. The
byte-widening helper reads exactly eight bytes and the store checks that
all sixteen destination bytes are writable. The offset regression also
checks signed extensions, unaligned memory, overlap, and non-wrapping
effective addresses.

## ARM64 throughput

Rates are MiB/s of the original 8-bit samples. Each row reports the
medians from nine samples per run on an M4 Max with AC power, background
virtualization, and indexing. The JavaScript stock column aggregates the
stock medians from each pair. The Wago columns aggregate the forward
and reverse runs. [Raw samples and host snapshots](arm64-results.tar.gz).

| Runtime | Input per call | Stock SIMD | as-simd with SIMD | Handwritten SIMD | SIMD-free polyfill | SIMD-free as-simd |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 27,270 | 27,893 | 16,039 | 70 | 7,062 |
| JavaScriptCore | 64 KiB | 25,182 | 30,111 | 25,301 | 85 | 8,564 |
| Wago | 64 KiB | 12,748 | 15,759 | 10,891 | 58 | 5,442 |
| V8 | 1 MiB | 27,244 | 29,034 | 15,933 | 72 | 7,287 |
| JavaScriptCore | 1 MiB | 24,890 | 29,309 | 24,383 | 90 | 8,387 |
| Wago | 1 MiB | 12,816 | 15,957 | 10,961 | 60 | 5,492 |

The two SIMD-free builds differ only by `AS_SIMD_WORD_LOAD_CONSTRUCTORS`.
The SIMD column uses the existing native optimizer. Stock SIMD and the
handwritten kernel compile without the transform.

## Reproduce

```sh
npm run build:transform
node transform/__tests__/word-memory-offsets.test.mjs
for engine in v8 jsc wago; do
  sh corpora/pixels/build.sh arm64 "$engine"
done
sh corpora/json-as/digit-runs/build-wago.sh build/pixels-widen/wago-runner
python3 ~/benchmark-lock.py --wait --owner 'as-simd: pixel widening' -- \
  sh corpora/pixels/measure.sh
```

The measurement script generates a deterministic 256-byte payload.
The runners report length in output bytes. Divide that length by two to
get input bytes before converting to MiB/s.

## UTF-8 decoding

The same lowering applies to the ASCII prefix in
[`utf-as/decode-prefix/index.ts`](../utf-as/decode-prefix/index.ts). With
SIMD disabled, the eight widening stores in each 64-byte prefix iteration
compile without vector allocations. This was checked with utf-as
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. The native build and both
SIMD-free builds matched on valid text in both directions and on 650
prefix cases spanning invalid input, aliases, and page boundaries.

From the stage prepared by the decoder's build script, compile
`decode-prefix.ts` with `--disable simd --use GP=2 --transform as-simd -O3
--exportRuntime`. Set `AS_SIMD_WORD_LOAD_CONSTRUCTORS=0` for the control.
Pass the native and SIMD-free Wasm paths to
`node corpora/utf-as/decode-prefix/check.mjs` from the repository root.
