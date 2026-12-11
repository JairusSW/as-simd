# Boolean reductions of packed lane tests

A packed equality mask normally isolates the carry in each lane so every
returned bit identifies the correct lane. When the compiler can see that
a mask only contributes to an OR that is compared with zero, it can use a
subtract-and-mask detector. A borrow may also mark another lane, but it
cannot change whether the whole result is zero. The transform handles
a common lane mask factored out of the OR and preserves the order of
assignments in its operands.

The two AssemblyScript examples scan for NUL or the all-ones byte or
halfword. Both use the exact mask in the source. The comparison isolates
`AS_SIMD_SWAR_BOOLEAN_ZERO` in SIMD-free modules. Rates count input data
for a 64 KiB scan over the pinned Twitter payload.

## Throughput

| Host and engine | Byte scan, MiB/s | Halfword scan, MiB/s |
| --- | ---: | ---: |
| M4 Max V8 | 17,585 → 21,906 | 17,417 → 22,049 |
| M4 Max JavaScriptCore | 18,120 → 24,054 | 18,081 → 23,741 |
| Ryzen V8 | 10,678 → 13,780 | 10,679 → 13,739 |
| Ryzen JavaScriptCore | 11,111 → 16,118 | 11,140 → 16,165 |

The paired result improved 24–45% across the two scans. The x64 and ARM64
deployment profiles now select this rule. The comparison held the arch
constant and measured both module orders. Compiling the standalone
24-program fallback cohort with the flag on and off produced identical
Wasm on both architectures. [Paired samples](results).

## Reproduce

From the as-simd root, use AssemblyScript 0.28.20 and the
[Twitter fixture](../README.md#build-the-24-standalone-programs).
Set `arch=x64` on Hub and `arch=arm64` on Apple Silicon.

```sh
npm run build:transform
arch=x64
payload=build/twitter.min.json
sh corpora/packed-zero/run.sh "$arch" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed Boolean masks' -- \
  sh corpora/packed-zero/run.sh "$arch" measure "$payload"
node corpora/packed-zero/report.mjs build/boolean-zero "$payload" build/boolean-zero/results
```

The transform suite checks the Boolean reduction, separately published
masks, a partial mask and local writes on either side of the reduction.

Pass `corpora/packed-zero/results` to the reporter to verify the archived
samples against the rebuilt modules and payload digest.
