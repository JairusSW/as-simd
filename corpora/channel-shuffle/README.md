# Packed byte routing for audio and pixels

Regular byte shuffles can interleave two channels, extract one channel
from a stereo stream, or split red and green samples out of RGBA.
With Wasm SIMD disabled, as-simd recognizes these lane indices in
ordinary `i8x16.shuffle` and generic `v128.shuffle` calls. It spreads
four bytes with two shift-and-mask stages or gathers every second or
fourth byte into contiguous words without allocating vector objects.
The operations run on unaligned inputs and
preserve live scratch and stores before a later memory trap.

## Apple M4 Max

Each cell gives plain SIMD, the direct scalar polyfill, handwritten
scalar, and automatic scalar in MiB/s of input at 1 MiB.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Interleave low halves | 37,402 / 173 / 10,213 / **10,318** | 37,318 / 188 / 11,542 / **11,397** | 19,329 / 121 / 7,524 / **8,319** |
| Interleave high halves | 37,522 / 104 / 10,045 / **10,045** | 36,618 / 122 / 11,089 / **11,261** | 19,738 / 77 / 7,962 / **7,818** |
| Extract right stereo channel | 37,311 / 174 / 9,235 / **9,178** | 36,406 / 190 / 10,175 / **10,301** | 19,528 / 124 / 6,876 / **6,811** |
| Split red and green channels | 27,908 / 103 / 7,659 / **8,265** | 37,810 / 120 / 8,226 / **8,984** | 19,557 / 77 / 6,034 / **6,730** |

Relative to the previous optimized scalar build, the rewrite ran
**54–107× faster** at 1 MiB. It ranged from **1.8% below to 11.5%
above** handwritten scalar. Plain SIMD led all four operations.
The captured rounds used AC power and recorded background activity.
[Raw samples at 64 KiB and 1 MiB](results/arm64)

## Reproduce

Use the [pinned benchmark input](../README.md#build-the-24-standalone-programs)
and [Wago runner](../stream-order#reproduce). Set `arch=x64` on AMD64.

```sh
npm run build:transform
arch=arm64
sh corpora/channel-shuffle/run.sh "$arch" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed channel shuffles' -- \
  sh corpora/channel-shuffle/run.sh "$arch" measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "build/channel-shuffle/results/$arch"
```

At `-O3` the ARM64 V8, JavaScriptCore, and Wago profiles take this
path in SIMD-free builds. Set `AS_SIMD_WORD_BYTE_ROUTING=0` to disable it
or `1` to test it on another target.
