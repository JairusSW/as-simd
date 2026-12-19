# Pointwise binary SIMD-free schedules

The [AssemblyScript corpus](index.ts) contains 26 ordinary two-input vector
loops: wrapping and saturating arithmetic, unsigned averages, min/max, XOR,
and AND-NOT. Every export has the same pointer layout. The builder compares
stock SIMD, the previous SIMD-free cursor path, forced word and tile schedules,
and the default optimizer. It checks exact outputs, unaligned and overlapping
spans, writes before traps, and strict SIMD-free feature validation. A second
builder checks the six architecture and engine profiles.

The guarded word schedule is profitable for **two-input XOR** and **unsigned
16-bit average** across M4 Max and Ryzen 9 5950X on V8, JavaScriptCore, and
Wago. The default now selects those operations in the portable profile, all
three AMD64 speed profiles, and the ARM64 V8 and JavaScriptCore speed
profiles. ARM64 Wago retains its prior speed profile: its forced 16-bit
average was 0.935× the existing loop. The selection requires direct vector
loads and the existing full-span and overlap proof; its ordered tail preserves
the original vector access order. No application names enter the rule.

Geometric throughput ratios below compare the four selected operations
(signed 16-bit subtraction, AND-NOT, XOR, and unsigned 16-bit average) with
the corresponding SIMD-free control. Each operation used a 1 MiB input,
4 MiB per round, nine samples, and both module orders. The portable rows
compare the forced word schedule with `AS_SIMD_WORD_CURSOR_MAPS=0`; the
speed-profile rows compare the selected default or forced trial against its
matched control. ARM64 Wago's speed-profile row is a **forced trial**, not the
default.

| Host profile | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max portable | 1.510× | 1.753× | 1.103× |
| Ryzen portable | 1.371× | 1.272× | 1.742× |
| M4 Max speed | 1.072× | 1.131× | 0.972× forced trial |
| Ryzen speed | 1.427× | 1.305× | 1.623× |

Two-input XOR alone gained 1.02–2.57× across the selected profiles. The
16-bit average gained 1.12–2.55×. Forced **8-bit averaging regressed** on
the portable builds, so the default leaves it on the prior schedule. These
are gains over the SIMD-free fallback, not stock native SIMD.

The existing 24-program ARM64 deployment corpus passed exact-output checks
on all profiles. Only PCM residual, bitmap difference, and RAID parity
changed in the ARM64 V8 and JavaScriptCore SIMD-free builds; Wago remained
byte-identical. The matched control modules equal the archived prior
`4e0e7e75` modules byte for byte. At 1 MiB, the three changed kernels gained
1.03×, 1.03×, and 1.03× on V8, and 1.02×, 1.18×, and 1.01× on JavaScriptCore,
respectively. The full 24-program geometric means were 1.003× and 1.018×.
The AMD64 corpus passed exact-output checks; its older SIMD-free archive
predates several other optimizer changes, so this capture does not reuse its
throughput numbers.

[Raw paired samples, per-operation ratios, and module hashes](results/word-map-selection)
include both hosts, all three runtimes, the ARM64 speed-profile comparison,
the AMD64 speed-profile comparison, and the ARM64 24-program control pair.
The input is the pinned Twitter payload from the
[24-program corpus](../cohort/README.md). Node 26.4.0 and Bun 1.4.0 ran on
M4 Max; Node 26.4.0 and Bun 1.4.5 ran on Ryzen. Wago was pinned to
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
atock -t test -- npm run test:pointwise
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh \
  build/pointwise-binary/runner corpora/stream-order/wago.go
atock -t bench -d 'as-simd: pointwise binary maps' -e 5m -- \
  sh corpora/pointwise-binary/measure.sh build/pointwise-binary \
    build/twitter.min.json build/pointwise-binary/runner/wago
atock -t bench -d 'as-simd: pointwise speed profiles' -e 5m -- \
  sh corpora/pointwise-binary/measure-targets.sh arm64 \
    build/pointwise-binary build/twitter.min.json build/pointwise-binary/runner/wago
atock -t test -- sh corpora/pointwise-binary/cohort-arm64.sh build
atock -t bench -d 'as-simd: ARM64 24-program binary maps' -e 5m -- \
  sh corpora/pointwise-binary/cohort-arm64.sh measure
```

For AMD64, stage the built Wasm modules, payload, runner, measurement scripts,
and its `corpora/applications` and `corpora/host-snapshot.mjs` dependencies on
the target, then run the same measurements with `atock --on remote` and `x64`.
`node corpora/pointwise-binary/report.mjs` verifies every receipt against the
rebuilt module and payload hashes after both hosts' receipts are present.
Run `archive.mjs` after collecting all profiles to write the compact archive.
