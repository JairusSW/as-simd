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

## Pairing native widening loads

The ARM64 Wago profile shares a 16-byte SIMD load between neighboring
8-byte widening iterations. The low and high halves feed the original
arithmetic and stores in groups of eight. JavaScriptCore uses four-wide
groups for unsigned byte replication. The shuffle duplicates each byte
and a single halfword shift keeps the desired high bits. These schedules
take the fast path for disjoint, fully in-bounds spans. The original load
and store order handles overlaps, short inputs, and accesses that can trap.

`native-streams.ts` also exercises signed PCM widening and unsigned
depth expansion. Rates are input MiB/s at 1 MiB on M4 Max. The JavaScriptCore
row shows medians from separate pairs against stock SIMD and the previous
transform. Wago combines per-process median rates in two module orders.

| Runtime | Kernel | Stock SIMD | Previous transform | Paired schedule | vs stock SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| JavaScriptCore | Luma 8 → 10 | 24,997 | 29,144 | 38,392 | 1.54× |
| Wago | Luma 8 → 10 | 13,041 | 16,201 | 18,981 | 1.46× |
| Wago | PCM 8 → 16 | 12,926 | 19,042 | 21,043 | 1.63× |
| Wago | Depth 16 → 32 | 12,963 | 17,313 | 20,234 | 1.56× |

At 64 KiB, the corresponding stock-to-paired ratios were 2.32×, 1.44×,
1.63×, and 1.54×. The V8 paired-load variants gained up to 5% on luma at
1 MiB. TurboFan lowered the byte-replication shuffle to `tbl`, and the
shuffle variant lost 33% in the direct V8 comparison. V8 keeps its
existing schedule. The M4 was on AC power with background indexing and
virtualization. [Raw samples and host snapshots](arm64-native-results.tar.gz).

The default Wago module matched the measured eight-wide pairing module.
JavaScriptCore's generated luma function matched the measured four-wide
shuffle function. Its two other conversion functions matched the previous
profile. The 24-program application modules rebuilt byte for byte with
the change enabled or disabled on V8, JavaScriptCore, and Wago.

```sh
npm run build:transform
sh corpora/pixels/native.sh build arm64
sh corpora/json-as/digit-runs/build-wago.sh build/native-widen/wago-runner
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired widening loads' -- \
  sh corpora/pixels/native.sh measure arm64
```

Set `AS_SIMD_WIDEN_STREAM=0` to disable this schedule. The comparison uses
`pairs2`, `pairs4`, and `pairs8` for the load-only change, and `zip4` and
`zip8` to also try the byte-duplication rewrite.

## Widening maps with two inputs

[`widen-maps.ts`](widen-maps.ts) covers an alpha product and three PCM
maps. The transform shares each input load between two iterations. It
combines matching signed or unsigned extensions and multiplication into
`extmul_low` and `extmul_high`. Mixed signedness retains the separate
extensions. The span guard checks every input against the output. Inputs
may overlap each other, and repeated reads of the same bytes can share one
load even when they use different extensions.

The ARM64 Wago default uses eight-wide groups. JavaScriptCore uses
four-wide groups for these maps. The table reports input MiB/s per
source at 1 MiB on M4 Max. The handwritten baseline uses explicit
low and high extensions and a separately authored eight-wide loop.

| Runtime | Kernel | Stock SIMD | Handwritten | Previous as-simd | Paired as-simd |
| --- | --- | ---: | ---: | ---: | ---: |
| Wago | Luma alpha | 10,355 | 19,754 | 11,015 | 20,171 |
| Wago | PCM mix | 10,680 | 18,405 | 11,138 | 18,007 |
| Wago | PCM window | 10,477 | 19,893 | 10,832 | 20,019 |
| Wago | PCM gain | 9,848 | 18,202 | 11,200 | 17,881 |
| JavaScriptCore | Luma alpha | 22,676 | 24,568 | 23,625 | 27,702 |
| JavaScriptCore | PCM mix | 22,830 | 24,246 | 24,350 | 28,091 |
| JavaScriptCore | PCM window | 23,030 | 24,434 | 25,233 | 28,115 |
| JavaScriptCore | PCM gain | 22,393 | 24,543 | 23,355 | 27,883 |

At 64 KiB, the selected schedules reached 1.66–1.87× stock SIMD on
Wago and 1.70–2.12× on JavaScriptCore. Turning off just widening-multiply
fusion on Wago dropped luma alpha and PCM window throughput by about 12%
at 1 MiB. V8 gains were small and size-dependent, so that profile keeps
its existing lowering. JavaScriptCore rates come from separate pairs.
Wago rates combine medians from forward and reverse profile orders.
The host used AC power with background virtualization and indexing.
[Raw samples and host snapshots](arm64-widen-maps-results.tar.gz).

```sh
npm run build:transform
export AS_SIMD_WIDEN_CORPUS=maps
sh corpora/pixels/native.sh build arm64
sh corpora/json-as/digit-runs/build-wago.sh build/native-widen-maps/wago-runner
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired widening maps' -- \
  sh corpora/pixels/native.sh measure arm64
```

Use `AS_SIMD_WIDEN_MULTIPLY=0` to isolate the multiply fusion. Tests
cover mixed signedness, an out-of-bounds second input, aliased inputs,
and an overlapping destination. The word-memory regression also checks
three input cursors with different offsets and a shared signed/unsigned read.
The default modules matched their measured profiles byte for byte. The
24-program application cohort also rebuilt byte for byte with the new
schedule enabled or disabled on all three ARM64 profiles.

The float-to-pixel corpus exercises native SIMD quantization to
unsigned bytes and 16-bit depth. [Clamp fusion results and reproduction](quantize.md).
The same transform handles signed image bytes and PCM8 and PCM16 audio.
[Signed quantization results and reproduction](quantize-signed.md).
The same source patterns can pack quantized values directly into
integer words on SIMD-free runtimes.
[SIMD-free quantization results and reproduction](quantize-words.md).
The transform can also count PCM rails and white pixels from those
packed outputs without rereading them.
[SIMD-free metering results and reproduction](quantize-word-meter.md).
