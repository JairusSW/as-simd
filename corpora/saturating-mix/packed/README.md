# Signed saturation with SIMD disabled

The x64 packed arithmetic profile lowers signed 8- and 16-bit saturating
addition and subtraction to operations on two GP words. Per-lane guard bits
contain the carry or borrow. The resulting overflow flags flip the wrapped
sign and fill the lower bits only on positive overflow. Existing
AssemblyScript SIMD calls select this lowering without source edits when
compiled with `--disable simd`, `AS_SIMD_TARGET=x64`, and
`AS_SIMD_WORD_ARITHMETIC=1`. Set `AS_SIMD_WORD_SIGNED_SATURATION=0` to
measure the previous fallback or `branch` to skip clamping when neither
word overflows.

The corpus compares the previous fallback, native SIMD, the automatic
lowering, and three handwritten GP schedules. It uses 64 KiB of PCM from
the checked-in tone fixture. The loud fixture applies a sixfold gain.
The signed 16-bit difference on that fixture clips about 53% of samples.
The signed 8-bit kernels operate on the same raw bytes as signed samples.
The independent check covers every byte pair, 128,000 halfword pairs,
unaligned addresses, and overlapping spans.

## Ryzen 7 7800X3D

Rates are MiB/s of input on `hub@hub`, combining medians from both module
orders. Each JS pair used its own matched control. Wago ran all variants
in one interleaved comparison.

| Runtime and kernel | Plain SIMD | Previous fallback | Automatic branchless | Automatic with branch |
| --- | ---: | ---: | ---: | ---: |
| V8 signed 8-bit difference | 32,841 | 3,356 | 5,275 | 5,484 |
| JavaScriptCore signed 8-bit difference | 23,747 | 3,067 | 5,111 | 5,196 |
| Wago signed 8-bit difference | 16,885 | 2,720 | 3,983 | 3,752 |
| V8 16-bit mix | 33,433 | 4,869 | 5,265 | 7,898 |
| JavaScriptCore 16-bit mix | 27,647 | 4,537 | 5,343 | 7,464 |
| Wago 16-bit mix | 16,923 | 3,824 | 4,009 | 5,000 |

The branchless signed 8-bit difference reached 1.57×, 1.67× and 1.46×
the previous fallback on V8, JavaScriptCore and Wago, respectively. It
beat the fastest branchless handwritten schedule by 2.8% on V8 and 2.3%
on JavaScriptCore. It reached 89% of that schedule on Wago. The branch
helps the 16-bit mix, where clipping is rare.
For the loud 16-bit difference, the same branch cost about 4% on Wago
relative to the previous fallback, so the default uses the branchless
schedule. [V8 timings](../../results/hub-packed-saturation-node-auto-tone-forward.jsonl),
[JavaScriptCore timings](../../results/hub-packed-saturation-bun-auto-tone-forward.jsonl),
[Wago timings](../../results/hub-packed-saturation-wago-tone-forward.jsonl).

## Reproduce

Use AssemblyScript 0.28.20 and the existing
[Wago stream runner](../../stream-order#reproduce) at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  sh corpora/saturating-mix/packed/build.sh x64 "$engine"
done
node corpora/saturating-mix/packed/pcm.mjs build/packed-saturation/pcm
python3 ~/benchmark-lock.py --wait --owner 'as-simd: signed packed saturation' -- \
  sh corpora/saturating-mix/packed/measure.sh x64 build/packed-saturation/pcm \
    build/packed-saturation/results "$WAGO_RUNNER"
node corpora/saturating-mix/packed/report.mjs x64 build/packed-saturation/pcm \
  build/packed-saturation/results '' wago
```
