# Grouped streams with forward overlap

Set `AS_SIMD_GROUPED_FORWARD_OVERLAP=1` to let forward grouped
loops run when the destination starts inside an input span at a
sufficient distance from its start. The existing bounds checks
still cover the full spans. Each group can move loads ahead of
stores within its checked read window. Later groups still read
the bytes written by earlier groups.

The minimum distance is one group of vectors plus the largest
load offset. A pipeline that carries two vectors also reserves
space for the next pair. Close overlap uses the ordered fallback.

The fixture covers saturating PCM mix, PCM residual, rounded luma
blend, bitmap difference, RAID parity, and a mask with a three-byte
load displacement. The reference is the original AssemblyScript SIMD
and a handwritten four-vector loop. The tests compare memory and
traps at the distance cutoff, near the end of linear memory, and
when the destination overlaps either input.

## Measurements

These are the geometric means against the matched control at 1 MiB.
Ranges cover aligned and one-byte-shifted buffers with 256-byte forward
overlap. The SIMD pipeline includes all six kernels. The mixed column
covers bitmap difference, RAID parity, and the displaced-load mask.

| Host | Runtime | SIMD pipeline | Mixed GP/SIMD |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 0.97–1.03× | 0.88–0.93× |
| M4 Max | JavaScriptCore | 0.97–1.03× | 0.88–0.92× |
| M4 Max | Wago | 1.10–1.27× | 0.76–0.77× |
| Ryzen 9 5950X | V8 | 0.72–1.00× | 0.83–0.85× |
| Ryzen 9 5950X | JavaScriptCore | 0.73–1.03× | 0.88–0.92× |
| Ryzen 9 5950X | Wago | 0.72–0.82× | 0.80–0.82× |

On M4 Wago, the aligned PCM residual reached 38,867 MiB/s.
That is 1.95× stock SIMD, 1.27× the matched control, and 1.34×
handwritten SIMD. Aligned RAID parity rose from 24,493 to
32,400 MiB/s against the matched control. The disjoint SIMD
geometric means on all six host/runtime combinations fell within
1% of control. These forced-schedule experiments remain opt-in.

[M4 SIMD pipeline with aligned overlap](results/arm64-end8pipe-overlap-0.md) ·
[Ryzen SIMD pipeline with aligned overlap](results/x64-end8pipe-overlap-0.md) ·
[All layouts, checksums, and raw samples](results).

## ARM64 Wago default

The speed profile selects the eight-vector pipeline at 64 KiB and
above for eligible halfword residuals, byte averages, AND-NOT masks,
and in-place XOR parity. It enters the pipeline only when at least
one input overlaps forward and every input passes the read-window
and full-span checks. Ordinary disjoint buffers continue through
the previous schedules. Set `AS_SIMD_GROUPED_FORWARD_OVERLAP=0`
to disable the selection.

The six-kernel overlap fixture includes PCM mix in the geometric
means below. The layout and baselines match the earlier experiment.

| Input | Placement | vs. stock SIMD | vs. prior profile | vs. handwritten |
| --- | --- | ---: | ---: | ---: |
| 64 KiB | Aligned | 1.54× | 1.19× | 1.22× |
| 64 KiB | Shifted | 1.47× | 1.16× | 1.19× |
| 1 MiB | Aligned | 1.63× | 1.22× | 1.30× |
| 1 MiB | Shifted | 1.44× | 1.10× | 1.15× |

The 24-program disjoint cohort averaged 0.999–1.002× its prior
profile at those same sizes and placements. Exactly four bodies
changed in the ARM64 Wago cohort. The other 17 profile modules
across ARM64 and x64 matched their controls byte for byte. The
ARM64 Wago cohort module grew by 2.9 KiB.

The first candidate also selected signed saturating add. Shifted
64 KiB disjoint PCM mix reached 0.69× control, so the default
excludes that form. The final PCM mix body matches control byte for
byte. Its shifted 64 KiB comparison reached 1.00× in forward
order and 0.79× in reverse order.

[Aligned default results](results/arm64-wago-default-overlap-0.md) ·
[Shifted default results](results/arm64-wago-default-overlap-1.md) ·
[Default and disjoint cohort samples](results/arm64-wago-default-samples.tar.gz).

## Reproduce

`end8pipe` requests the eight-vector SIMD pipeline.
`pairs8m` requests pairs that alternate packed GP operations and
SIMD operations in matching bitwise loops. Both builds keep the
same schedule options in the control and candidate and toggle
only the forward-overlap guard. The run uses the pinned Twitter
fixture from the sibling json-as checkout.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh -ec '
  for schedule in end8pipe pairs8m; do
    sh corpora/overlap-streams/run.sh build "$1" "$schedule"
  done
' sh "$arch"
atock -t bench -d 'as-simd: grouped overlapping streams' -e 2m -- \
  sh corpora/overlap-streams/capture.sh "$arch"
sh corpora/overlap-streams/archive.sh "$arch"
```

Use `arch=x64` on AMD64. To cross-build, use the `modules` action
and build the pinned Wago runner with `GOOS=linux GOARCH=amd64`.
Stage the modules, fixture, runner, and measurement scripts on the
AMD64 machine and run `capture.sh` under `atock` there.

The capture times both module orders at 64 KiB and 1 MiB. It tests
aligned disjoint buffers and a destination 256 bytes into the
first source, with both aligned and one-byte-shifted placement.
The second source has a separate span. The archive command checks
the input and module digests and replays the per-kernel reports.

To reproduce the selected Wago profile and the disjoint cohort
comparison on an ARM64 host, build and run the same revision as
the archived manifest.

```sh
atock -t test -- sh -ec 'npm run build:transform; sh corpora/overlap-streams/default.sh build'
atock -t bench -d 'as-simd: Wago overlap and disjoint cohort' -e 2m -- \
  sh corpora/overlap-streams/default.sh measure
sh corpora/overlap-streams/default.sh report
```
