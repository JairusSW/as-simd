# 64-bit rotations in mixed SIMD and GP loops

The transform recognizes complementary shifts combined with OR or XOR when
both shifts take the same vector. In a GP iteration it emits a Wasm
`i64.rotl` for each lane. The vector iterations keep their original SIMD
operations. The matcher handles constant arguments to inlined shift helpers
when the temporary shift count has no other readers. Zero-distance
combinations, differing vector operands and live shift counts keep their
original behavior.

The x64 V8 and Wago profiles schedule eligible rotating multiply chains in
both register classes. V8 uses GP for the whole unrolled group when the
expression has three or more multiplies. JavaScriptCore uses GP for all
eligible rotate chains. The ordinary tail preserves vector-local and
memory behavior. Set `AS_SIMD_MIXED_ROTATES=0` to isolate the rule or use
`mixed` or `gp` to select a schedule explicitly.

## Throughput

Rates are MiB/s of input at 64 KiB on Hub's Ryzen 7 7800X3D. The programs
apply a 64-bit rotate mixer, two XXH64-style rounds, and a rotate/XOR
permutation independently to each word. The rates combine medians from
fresh processes with opposite module orders.

| Engine and program | Plain SIMD | Automatic | Speedup |
| --- | ---: | ---: | ---: |
| V8 rotate mixer | 6,504 | 11,410 | 1.75× |
| V8 hash rounds | 4,754 | 11,809 | 2.48× |
| V8 rotate/XOR permutation | 15,528 | 28,038 | 1.81× |
| JavaScriptCore rotate mixer | 4,472 | 9,304 | 2.08× |
| JavaScriptCore hash rounds | 4,027 | 11,842 | 2.94× |
| JavaScriptCore rotate/XOR permutation | 14,231 | 22,213 | 1.56× |
| Wago rotate mixer | 7,858 | 9,310 | 1.18× |
| Wago hash rounds | 5,967 | 9,083 | 1.52× |
| Wago rotate/XOR permutation | 13,525 | 20,970 | 1.55× |

Against the previous transform, the automatic hash rounds reached
1.89× on V8, 2.93× on JavaScriptCore, and 1.49× on Wago. Against the
handwritten four-way GP loop, the corresponding ratios were 1.01×, 1.00×,
and 1.19×. Small differences near parity are sensitive to the background
game and desktop activity recorded in the Hub samples. The new rule
leaves the prior x64 V8 and Wago schedule for the rotate/XOR permutation
in place. The existing 24-program application module was byte-identical
with the rotate rule enabled and disabled across the three x64 profiles.

In the exploratory M4 runs, forcing the mixed schedule for hash rounds
increased throughput from 3,276 to 7,330 MiB/s on V8 and from 1,787 to
2,475 MiB/s on JavaScriptCore. The ARM64 schedules remain explicit options.
The M4 was on AC power with other applications active and results varied more
between process orders.
[V8 samples](../../results/hub-rotate-chains-node-plain-auto-forward.jsonl),
[JavaScriptCore samples](../../results/hub-rotate-chains-bun-plain-auto-forward.jsonl),
[Wago samples](../../results/hub-rotate-chains-wago-forward.jsonl),
[M4 V8 samples](../../results/arm64-rotate-chains-node-plain-mixed-forward.jsonl),
[M4 JavaScriptCore samples](../../results/arm64-rotate-chains-bun-plain-mixed-forward.jsonl).

## Reproduce

Use [AssemblyScript 0.28.20 and the pinned Twitter input](../../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../../stream-order#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. The corpus checks unaligned and
overlapping spans, observable writes before traps, and main-loop tails.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  sh corpora/alu-mix/rotations/build.sh x64 "$engine"
done
node transform/__tests__/mixed-lanes.test.mjs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: fused 64-bit rotates' -- \
  sh corpora/alu-mix/rotations/measure.sh x64 build/twitter.min.json build/rotate-chains/results "$WAGO_RUNNER"
node corpora/alu-mix/rotations/report.mjs x64 build/twitter.min.json build/rotate-chains/results '' wago
```

To verify the archived Hub samples, replace the final three arguments to
the reporter with `corpora/results hub-rotate-chains- wago`. For M4, select
`arm64` when building the V8 and JavaScriptCore profiles and when running
the measurement and reporting scripts. Use `corpora/results arm64-rotate-chains-`
to verify the archived M4 samples.
