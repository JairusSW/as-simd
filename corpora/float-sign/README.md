# Strict floating-point and polarity statistics

These kernels compute products and accumulate floating-point samples
in their original lane order. They also count raw sign bits, including
negative zero and negative NaNs. The corpus covers f32 and f64 energy,
f32 correlation, and f32 energy with polarity from a separate channel.

The transform issues four independent products before advancing the
original floating-point add chain. It collects sign counts in SIMD
lanes, in GP words, or alternates the two per vector. The GP schedule
packs two 32-bit counts into each 64-bit accumulator. It can read a
separate polarity channel directly into GP registers. All schedules
check both full input spans before reordering loads. The original loop
handles tails and potentially trapping inputs.

The checker compares the floating-point lanes and integer count with
an independent JavaScript oracle. It covers unaligned inputs, overlapping
output, group tails, signed zeros, infinities, NaNs, and memory traps.
The handwritten baseline stages products and accumulates sign counts
in SIMD. The matched control uses the same transform with this pass
disabled.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/float-sign/run.sh build "$arch"
atock -t bench -d 'as-simd: strict FP and polarity statistics' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/float-sign/run.sh measure "$arch"
out="build/float-sign/$arch"
node corpora/float-sign/report.mjs "$out/results" "$out"
```

Set `AS_SIMD_FLOAT_SIGN` to `simd`, `gp`, or `mixed` to force a
schedule, or to `0` to disable the pass. For AMD64, cross-build the Wago
runner with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and transfer the
compiled Wasm, input fixture, runner, and measurement scripts. The
rates count one input plane's bytes.
