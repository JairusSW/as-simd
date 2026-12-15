# AMD64 PCM and parity stores

These AssemblyScript entry points use the same buffer maps as the
24-program application cohort. The stock build uses a regular
`v128.load`, lane operation, and `v128.store` loop. The handwritten
control unrolls four records and keeps each record's load and store order.

On Ryzen, the old V8 and JavaScriptCore PCM schedules lost almost half of
their throughput when the destination crossed cache-line boundaries.
The transform now checks the destination's 16-byte alignment before
using those schedules. At a one-byte destination offset, long disjoint
PCM spans can use aligned stores. The optimizer preserves the original
load addresses and lane operations, then shuffles adjacent results into
aligned vectors. The first and last writes stay inside the destination
span. Other misaligned destinations use the ordered loop. JavaScriptCore
also uses the ordered loop for misaligned three-load bitwise maps.

The bounds checks preserve the original loop for potentially trapping
or overlapping spans. The capture includes signed saturating PCM mix,
wrapping PCM residual, rounded luma blend, bitmap difference, and RAID
parity. The 24-program disassembly comparison found changes in the two
PCM functions on V8 and the two PCM functions plus RAID parity on
JavaScriptCore. The Wago build matched byte for byte.

Set `AS_SIMD_X64_ALIGNED_STORES=0` to restore the previous AMD64
schedules. Set `AS_SIMD_BINARY_SHIFTED_STREAM=stores` or `both-inputs`
to try explicit reconstruction at `AS_SIMD_BINARY_SHIFTED_PHASE`
(default `1`). The screen covers ordered, paired, hoisted-load, tiled,
end-indexed, and pipelined loop schedules.

## Ryzen 9 5950X results

The 1 MiB inputs and destinations began one byte past a 64-byte boundary.
The rates and speedups below use the geometric mean of the forward and
reverse comparisons. The prior profile and plain SIMD ran in separate
pairs against the updated profile.

| Runtime | Map | Prior → updated MiB/s | vs. prior | vs. plain SIMD | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | PCM mix | 13,358 → 23,592 | 1.78× | 1.02× | 1.07× |
| V8 | PCM residual | 13,278 → 22,598 | 1.72× | 1.07× | 1.06× |
| JavaScriptCore | PCM mix | 12,662 → 23,535 | 1.86× | 1.06× | 1.01× |
| JavaScriptCore | PCM residual | 12,702 → 29,325 | 2.31× | 1.02× | 1.04× |
| JavaScriptCore | RAID parity | 13,677 → 24,796 | 1.82× | 1.26× | 1.01× |

With 64 KiB one-byte-offset buffers, PCM mix and residual reached
1.32× and 1.32× plain SIMD on V8 and 1.27× and 1.38× on JavaScriptCore.
Their gain over the prior transform was 2.43–2.57×. At both sizes, the
aligned cases for the changed functions ranged from 0.99× to 1.03× the
prior transform.

The prior profile remained slow when the destination moved by 64 or
128 bytes while the inputs stayed fixed. Adding 15 bytes aligned the
one-byte-offset destination and restored parity between the profiles.
The low destination bits distinguish the measured cases independently
of whether the input and output have matching page offsets.

Wago used the same native module as before. At 1 MiB and phase one,
PCM mix measured 9,398 → 13,992 MiB/s (1.49×) over plain SIMD, and PCM
residual measured 9,405 → 16,008 MiB/s (1.70×). The optimized SIMD-free
profiles reached 3,713 and 6,200 MiB/s on V8, 4,010 and 7,982 MiB/s on
JavaScriptCore, and 3,229 and 5,093 MiB/s on Wago for the two PCM
maps. Those comparisons use the separately timed boxed polyfill baseline.
[Raw samples, build hashes, and throughput tables](ryzen-5950x.tar.gz).

## Reproduce

From the repository root, build the existing AssemblyScript kernels and
run the output, overlap, and trap checks.

```sh
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/stream-order/pcm-x64/build.sh build/pcm-x64
'
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- env GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
  sh corpora/json-as/digit-runs/build-wago.sh build/pcm-x64/wago-build \
  corpora/stream-order/wago.go "$revision"
printf '%s\n' "$revision" > build/pcm-x64/wago-revision
```

Copy the generated directory to an AMD64 host with `node` and `bun` on
`PATH`. The Wago driver and revision file are needed for the Wago run.
From the host's benchmark directory, measure both orders in one hold.

```sh
atock -t bench -a codex -d 'as-simd: AMD64 PCM and parity' -e 5m -- sh -eu -c '
  sh measure.sh confirm
  sh measure.sh skew
  sh measure.sh wago
'
```

Use `sh measure.sh screen` for the initial schedule comparison. Store
its receipts in a separate directory. Read any capture with
`node corpora/stream-order/pcm-x64/report.mjs RECEIPTS_DIRECTORY`.
Rates count the bytes in one input span. The timing runners compare
output bytes before collecting nine paired or rotating samples.
