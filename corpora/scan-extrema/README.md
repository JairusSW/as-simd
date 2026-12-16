# Grouped threshold scans

The three kernels find a control byte below 32, a signed PCM16 sample
at or below −30000, or an unsigned 32-bit counter above `0xa0000000`.
Each reports the byte offset or the input length. They use ordinary
AssemblyScript SIMD instructions.

The control groups four SIMD comparisons and ORs their masks. The
experimental schedules use a balanced tree of three lane-wise min/max
operations, then compare once. One checks the resulting lane bitmask
and the other uses `v128.any_true`. Both let the source loop locate the
first hit within a candidate group, handle the tail, and preserve traps.
The handwritten baseline uses the same min/max trick with an any-bit test.

The checker visits every match position across the prefix, groups and
tail. It tests values next to the threshold, unaligned input, a hit
before a later out-of-bounds load, and the corresponding no-hit trap.
The timed fixture contains no hits and measures complete input spans.

| Host and schedule | V8 vs stock | JavaScriptCore vs stock | Wago vs stock |
| --- | ---: | ---: | ---: |
| M4 Max, any bit | 3.10–4.65× | 3.02–4.29× | 1.80–2.20× |
| Ryzen 9 5950X, lane bitmask | 2.43–2.82× | 2.12–2.53× | 2.31–3.50× |

The AMD64 lane-bitmask schedule beat handwritten SIMD by 10–28%.
Against the existing grouped scan, it gained up to 58% on V8. The
64 KiB control-byte scan on V8 measured 0.94× the grouped control.
The 64 KiB negative-peak scan on JavaScriptCore also measured 0.94×
the grouped control.
[M4 rates](results/arm64.md) · [M4 samples](results/arm64-samples.tar.gz) ·
[Ryzen rates](results/x64.md) · [Ryzen samples](results/x64-samples.tar.gz).

The original layout lost up to 23% on 16-byte misses and 14% on 64-byte
misses in the M4 JavaScript engines. The guarded layout tests the
remaining span before reading the memory limit and uses a single test
at the grouped loop backedge. On M4 Wago, full-span misses reached
1.62–2.17× stock and 1.05–1.08× handwritten SIMD. On Ryzen Wago, they
reached 2.37–3.75× stock and 1.16–1.26× handwritten SIMD. The 16- and
64-byte Wago misses stayed within 1.5% of stock across both hosts.
The ARM64 and AMD64 Wago speed profiles now select the guarded layout
for matching scans with an immediate scalar return. V8 and
JavaScriptCore still have short cases below stock.
[Early-hit samples](results/arm64-early-hits.tar.gz).
[M4 guarded full-span rates](results/arm64-layout.md) ·
[M4 guarded short and early-hit rates](results/arm64-layout-short.md) ·
[M4 guarded samples](results/arm64-layout-samples.tar.gz).
[Ryzen guarded full-span rates](results/x64-layout.md) ·
[Ryzen guarded short and early-hit rates](results/x64-layout-short.md) ·
[Ryzen guarded samples](results/x64-layout-samples.tar.gz).

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/scan-extrema/run.sh build "$arch"
atock -t bench -d 'as-simd: grouped threshold scans' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/scan-extrema/run.sh measure "$arch"
out="build/scan-extrema/$arch"
node corpora/scan-extrema/report.mjs "$out/results" "$out"
```

Use `measure-layout` in place of `measure` to collect paired guarded
comparisons, short scans and early hits in one benchmark slot. Pass
`layout` as the last argument to `report.mjs` for the full-span report,
and run `node corpora/scan-extrema/report-short.mjs "$out/results" "$out"`
for the short and early-hit report.

Set `AS_SIMD_SCAN_EXTREMA=auto` for the measured ARM64 any-bit or AMD64
lane-bitmask schedule. Set `AS_SIMD_TARGET` to `arm64` or `x64` for a
known deployment, or to `native` for a same-host build. You can also
force `1` for lane bitmasks or `any` for any-bit tests. This setting
enables grouping for matching threshold scans. The matched control enables
general grouping with `AS_SIMD_GROUP_SCANS=1` and disables threshold folding with
`AS_SIMD_SCAN_EXTREMA=0`. Use `AS_SIMD_SCAN_EXTREMA_LAYOUT=guarded` to try
the guarded layout with an explicitly enabled threshold schedule.

Run `sh corpora/scan-extrema/run.sh verify-profile "$arch"` to check that
the automatic selection emits the measured Wasm. To reproduce the
early-hit sweep on M4, run `node corpora/scan-extrema/probe.mjs "$out/v8"`
and `bun corpora/scan-extrema/probe.mjs "$out/jsc"` in one benchmark slot.

To cross-build the AMD64
Wago runner, set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` for the build
command, then stage the compiled Wasm, runner, input and measurement
scripts on the target machine.
