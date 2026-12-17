# Bounded lane comparisons

On x64, the transform uses signed SIMD comparisons when it can prove
that both operands have the same sign bit in every lane. It follows
constants, masks, logical shifts, unsigned widening, and local assignments
before scheduling the loop. A local proof must hold for its initial zero
and all assignments, including writes on backedges. At the unsigned
midpoint, the comparison reduces to a sign test even when the input is
unconstrained. These rewrites keep the original operand evaluation order.

The three AssemblyScript kernels classify binary16 NaNs and E5M2
overflow, check the code-point bounds in four-byte UTF-8, and produce the
nonnegative-sample mask for offset-binary PCM. The oracle tests all
65,536 halfwords and all 2,097,152 UTF-8 payloads, using unaligned buffers.

## Ryzen 9 5950X results

At 1 MiB, the table gives MiB/s of input from the stock SIMD pair and
the median ratios from separate pairs against stock SIMD and the same
transform with this rewrite disabled. Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64` ran on logical CPU 2 with AssemblyScript 0.28.21 modules.

| Engine | Kernel | as-simd MiB/s | vs. stock SIMD | vs. prior transform |
| --- | --- | ---: | ---: | ---: |
| V8 | Binary16 classification | 31,477 | 4.81× | 1.75× |
| V8 | UTF-8 bounds | 16,632 | 3.26× | 1.01× |
| V8 | PCM mask | 34,980 | 1.27× | 1.11× |
| JavaScriptCore | Binary16 classification | 33,173 | 2.03× | 1.53× |
| JavaScriptCore | UTF-8 bounds | 9,098 | 1.13× | 1.00× |
| JavaScriptCore | PCM mask | 33,149 | 1.08× | 1.12× |
| Wago | Binary16 classification | 22,805 | 2.29× | 1.46× |
| Wago | UTF-8 bounds | 13,781 | 1.87× | 1.00× |
| Wago | PCM mask | 33,618 | 2.15× | 1.80× |

The existing range fusion already handled the UTF-8 predicate. The
binary16 classification result on JavaScriptCore varied by process
order at 64 KiB and reported 0.90× against the prior transform there.
The 24-application regression corpus passed its output checks, and the
three x64 engine builds were byte-identical with the rewrite on and off.

## Reproduce

```sh
atock -t build -- npm run build:transform
atock -t build -- sh corpora/lane-comparisons/run.sh build
atock -t test -- sh corpora/lane-comparisons/run.sh verify
atock -t bench -d 'as-simd: bounded lane comparisons' -- sh corpora/lane-comparisons/run.sh measure
sh corpora/lane-comparisons/run.sh report
```

Set `AS_SIMD_LANE_COMPARISONS=0` to isolate the rewrite in another x64
build. The archive includes emitted Wasm and both measurement orders.
Regenerate its input with
`node corpora/float-formats/input.mjs build/lane-comparisons/input.bin fp8-convert`.
[Raw Ryzen samples and the full report](ryzen-samples.tar.gz).
