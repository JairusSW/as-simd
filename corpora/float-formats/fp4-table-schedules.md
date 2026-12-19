# SIMD-free FP4 dot schedules

OCP E2M1 values are integer multiples of 0.5. A lookup can return the
sum of two products in exact quarter units. The 64 KiB schedule XORs
the high-nibble sign from the right byte into the matching sign in the
left byte. The right byte then needs only seven bits in the index.
The two low-nibble signs stay in the index, which avoids the extra
bit packing required by the 32 KiB schedule.

The 2 KiB radix schedule groups four products into a 64-bit integer
multiply. Each lookup encodes two signed radix-65,536 digits. Two
lookups form a four-digit operand, with the right operand's digits in
reverse order. The desired dot is the product's central coefficient.
The lower terms contribute less than half its place value, so adding
half that place and shifting recovers the signed coefficient exactly.
FP4 still rounds once to FP32. MXFP4 preserves its scale handling,
block boundaries, and FP64 reduction order. OCP MX defines the dot
in terms of the two scale factors and the element products, with
internal precision and evaluation order left to the implementation.
[OCP MX 1.1, §§5.3.3 and 6.1](https://www.opencompute.org/documents/ocp-microxcaling-mx-specification-v1-1-0/).

The transform defaults to the 64 KiB schedule for matching library code
in the ARM64 speed profiles for V8, JavaScriptCore, and Wago when SIMD is
disabled and the transform can use private memory. Set
`AS_SIMD_FP4_TABLE=0` for the original 512-byte table or
`AS_SIMD_FP4_TABLE=radix` for the 2 KiB experiment. The existing
`compact` and `direct` overrides select 32 KiB and 128 KiB.

## Apple M4 Max results

Rates count one input operand. At 1 MiB, the report combines the
forward and reverse median timings using their geometric mean. All Wasm modules in this comparison
disable SIMD. The original uses the 512-byte table. The host was on AC
with a background VM and media analysis active.

| Engine | FP4 original → 64 KiB | MXFP4 original → 64 KiB |
| --- | ---: | ---: |
| V8 | 2,279 → 2,993 MiB/s (1.31×) | 2,421 → 3,175 MiB/s (1.31×) |
| JavaScriptCore | 2,499 → 3,317 MiB/s (1.33×) | 1,768 → 3,423 MiB/s (1.94×) |
| Wago | 2,267 → 3,113 MiB/s (1.37×) | 1,794 → 2,825 MiB/s (1.57×) |

In separate paired comparisons, the 64 KiB schedule ran 3–12% faster
than the 32 KiB schedule and 1–7% faster than the 128 KiB schedule.
The 2 KiB schedule ranged from 0.87× to 1.26× the original, with
its largest gain in JavaScriptCore MXFP4. The Wasm sizes for the
original, 2 KiB, and 64 KiB modules were 7,158, 8,229, and 69,824 bytes.
[Raw samples, host snapshots, summaries, and hashes](results/arm64-fp4-table-schedules.tar.gz).

## Reproduce

The checks cover every packed byte pair, every sign pattern for eight
maximum-magnitude products, exact reads at the end of memory, and the
conversion and MX scale fixtures. The default ARM64 modules for all
three engines are byte-identical to the measured 64 KiB module.

```sh
atock -t build -d 'as-simd: build FP4 table schedules' -- sh -eu -c '
npm run build:transform
sh corpora/float-formats/build-fp4-table-schedules.sh
sh corpora/float-formats/build-fp4-table-schedules.sh verify-default
root=build/float-formats
sh corpora/json-as/digit-runs/build-wago.sh "$root/fp4-dot-wago"
'
atock -t bench -d 'as-simd: FP4 table schedules' -e 30m -- sh -eu -c '
root=build/float-formats
for candidate in radix sign-fold; do
  for profile in "fp4-pairs-$candidate" "fp4-pairs-$candidate-compact" "fp4-pairs-$candidate-direct"; do
    sh corpora/float-formats/measure.sh "$root/fp4-dot-wago/wago" "$profile"
    node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
  done
done'
```
