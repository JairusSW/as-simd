# Grouped MXFP4 scale loads

The optimizer can load the UE8M0 scale bytes for two or four MXFP4
blocks at once. A packed zero-byte test on the complemented scale
codes checks both words for the NaN code, 255. The group then computes
each block with the existing SIMD or SIMD-free FP4 dot. FP64 additions
still execute in block order and the complete dot rounds to FP32.
[OCP MX 1.1, §§5.4.1 and 6.1](https://www.opencompute.org/documents/ocp-microxcaling-mx-specification-v1-1-0/).

The transform enables this path in private Wasm32 memory. Both scale
spans must fit before the grouped loop can read ahead. A NaN in either
word lets the original loop handle the group from its first block.
This preserves an element trap in an earlier block and the early
return when a NaN precedes an inaccessible element or scale.

## Apple M4 Max results

Each arrow is a separately paired comparison with the previous tuned
profile at 1 MiB per operand. Rates are input MiB/s for one operand.
The host was on AC with background compilation and virtualization.

| Runtime | SIMD, four-block | SIMD-free, four-block |
| --- | ---: | ---: |
| V8 | 6,764 → 7,301 (1.079×) | 3,338 → 3,506 (1.050×) |
| JavaScriptCore | 12,582 → 12,495 (0.993×) | 3,451 → 3,002 (0.870×) |
| Wago | 7,200 → 7,868 (1.093×) | 2,794 → 2,495 (0.893×) |

At 64 KiB, four-block grouping gained 7.8% on native V8, 3.8% on
native Wago, and 6.5% on SIMD-free V8. Native Wago with two-block
grouping fell to 0.668× at 1 MiB. The ARM64 speed profiles automatically
choose the four-block loop on V8 and on Wago with SIMD enabled. All
six default binaries match the corresponding benchmark modules.
`AS_SIMD_MX_FP4_GROUP=0` selects the previous schedule. Use `2` or `4`
to compare both group widths.

V8 passed the MX oracle on the two- and four-block SIMD and SIMD-free
schedules. Wago replayed 12,532 fixture cases for each schedule.
Checks cover ordered cancellation, NaN in a later group member,
exact-fit scale spans, and element traps before NaNs.
[Raw samples, rates, build hashes, and host snapshots](results/arm64-mx-fp4-groups.tar.gz).

## Reproduce

```sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: build grouped MXFP4 comparisons' -- sh -eu -c '
npm run build:transform
sh corpora/float-formats/build-mx-fp4-groups.sh
sh corpora/float-formats/build-mx-fp4-groups.sh verify-default
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/fp4-dot-wago
'
python3 ~/benchmark-lock.py --wait --owner 'as-simd: grouped MXFP4 comparisons' -- sh -eu -c '
root=build/float-formats
for variant in simd-2 simd-4 swar-2 swar-4; do
  profile=fp4-pairs-mx-scale-group-$variant
  sh corpora/float-formats/measure.sh "$root/fp4-dot-wago/wago" "$profile"
done'
root=build/float-formats
for variant in simd-2 simd-4 swar-2 swar-4; do
  profile=fp4-pairs-mx-scale-group-$variant
  node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
done
```

## Packed exponent arithmetic and paired scaling

With `AS_SIMD_MX_FP4_PIPELINE=1`, the group adds its scale codes in
two packed GP values, one for even blocks and one for odd blocks. Each
halfword holds a scale-code sum plus the binary64 exponent bias for
quarter units. The largest finite result is 1,275, so it fits without
carrying into the neighboring halfword.

Mode `2` also reduces two SIMD block dots into separate lanes, widens
them to FP64, and scales them with one `f64x2.mul`. Each product is
exact in FP64. The final additions still execute in block order and
the result rounds once to FP32. Both modes use the existing guarded
fallback when scale loads could trap or a group contains a NaN.
[OCP MX 1.1, §§5.4.1 and 6.1](https://www.opencompute.org/documents/ocp-microxcaling-mx-specification-v1-1-0/#page=14).

With the four-block group held constant, the M4 Max capture produced
the following 1 MiB rates. Throughput counts one operand, including
its scale bytes.

| Runtime | Packed exponents, SIMD | Paired FP64 scaling, SIMD | Packed exponents, SIMD-free |
| --- | ---: | ---: | ---: |
| V8 | 6,946 MiB/s (0.975×) | 7,505 MiB/s (1.027×) | 3,535 MiB/s (0.996×) |
| JavaScriptCore | 12,210 MiB/s (1.011×) | 12,345 MiB/s (1.008×) | 3,113 MiB/s (1.037×) |
| Wago | 7,629 MiB/s (1.002×) | 4,121 MiB/s (0.531×) | 2,518 MiB/s (1.017×) |

The paired scaling schedule on V8 also gained 5.0% at 64 KiB, with
gains in both process orders at both sizes. ARM64 V8 now selects it
for speed builds using standard SIMD. The default build matches the
measured Wasm byte for byte. Set `AS_SIMD_MX_FP4_PIPELINE=0` to
compare the previous grouped code. JavaScriptCore's
SIMD-free packed exponent schedule improved both sizes against its
four-block control. That control is already an opt-in grouping on
JavaScriptCore. A direct comparison with its ungrouped default would
measure the combined effect. The host ran on AC with VM activity.
[Raw samples and replayed summaries](results/arm64-mx-fp4-pipeline.tar.gz).

Wago replayed 13,052 oracle cases for each native and SIMD-free
variant at group widths two and four. The checker places all 509
finite combined scale exponents in each packed position and checks
ordered cancellation, NaN scales, and traps at memory boundaries.

Mode `3` uses an equivalent reduction with canonical ZIP shuffles
and a contiguous cross-vector shift. It passed the same oracle
on Wago at both group widths. At 1 MiB on M4 Max it reached
7,624 MiB/s on V8 (1.037× the four-block control), 12,569 MiB/s
on JavaScriptCore (0.990×), and 5,000 MiB/s on Wago (0.629×).
The V8 candidate needs a direct pair against the selected mode `2`
to establish an improvement. The ZIP schedule remains opt-in.
[Raw ZIP samples and replayed summaries](results/arm64-mx-fp4-pipeline-zip.tar.gz).
Build it with
`build-mx-fp4-groups.sh pipeline-zip` and measure
`fp4-pairs-mx-scale-pipeline-simd-3`.

```sh
atock -t test -- sh -eu -c '
  npm run build:transform
  sh corpora/float-formats/build-mx-fp4-groups.sh pipeline
'
atock -t bench -d 'as-simd: MXFP4 packed exponent and scaling schedules' -- sh -eu -c '
  root=build/float-formats
  for variant in simd-1 simd-2 swar-1; do
    profile=fp4-pairs-mx-scale-pipeline-$variant
    sh corpora/float-formats/measure.sh "$1" "$profile"
    node corpora/float-formats/report.mjs "$root/$profile-results" arm64 "$profile"
  done
' sh "$WAGO_STREAM_RUNNER"
```
