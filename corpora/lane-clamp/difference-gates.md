# Difference gates without saturated arithmetic

A signed saturated difference has the same sign and zero test as
the exact difference. A signed comparison of that difference with zero
therefore becomes a comparison of the original samples. An unsigned
saturated difference is zero exactly when the left sample is less
than or equal to the right sample. Its nonzero test becomes an
unsigned greater-than comparison.

The transform applies the rule to byte and halfword lanes in both
native SIMD and SIMD-free builds. It keeps the two original operand
evaluations in order. The guarded map-fusion test also covers a
two-pass image operation that first stores a difference plane and
then overwrites it with a mask. On safe spans, forwarding the
intermediate lets the fused loop compute the comparison directly.
Overlapping or potentially trapping spans use the original path.

The AssemblyScript corpus has unsigned luma, signed pixel equality,
signed PCM, and unsigned depth masks. The oracle checks every
ordered byte pair and every halfword against boundaries and its
complement. It also checks unaligned overlapping output and the write
before an input trap.

The hand-written comparison builds use the same transform profiles as
the generated comparison builds. The stock SIMD build uses plain ASC
and the original saturated differences.

## ARM64 throughput

At 1 MiB on M4 Max, the native rule reached these input rates in MiB/s.
Parentheses give the ratio to stock SIMD in the same comparison.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Luma increase | 36,413 (1.00×) | 37,024 (0.93×) | 34,678 (3.55×) |
| Signed pixel match | 36,157 (1.00×) | 42,259 (1.03×) | 35,886 (1.60×) |
| PCM falling | 36,361 (1.00×) | 35,544 (0.98×) | 34,751 (2.43×) |
| Depth at most | 35,767 (1.00×) | 36,866 (0.99×) | 34,342 (1.55×) |

The SIMD-free rule reached 8,513–11,761 MiB/s on V8,
9,193–13,896 MiB/s on JavaScriptCore, and 7,607–10,030 MiB/s on Wago.
At that size it gained 1.32–2.05× over the preceding SIMD-free lowering.
The optimized native and SIMD-free artifacts matched their corresponding
handwritten builds byte for byte.

The capture used commit `683b830a`, AC power, and an active background VM.
V8 and JavaScriptCore used 8 MiB per round. Wago used 32 MiB per round and
rotated all six profiles. The archive contains both starting orders,
both buffer sizes, host snapshots, and the input and module hashes.
[Raw samples and replay summary](difference-gates-arm64.tar.gz).

## Reproduce

```sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: build difference gates' -- sh -eu -c '
npm run build:transform
node transform/__tests__/saturated-threshold.test.mjs
sh corpora/lane-clamp/saturated-threshold.sh build difference-gates
'
python3 ~/benchmark-lock.py --wait --owner 'as-simd: difference gate comparisons' -- \
  sh corpora/lane-clamp/saturated-threshold.sh measure difference-gates
node corpora/lane-clamp/report-saturated-threshold.mjs --gates
```
