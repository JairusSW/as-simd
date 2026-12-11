# Fusing text statistics scans

The JSON fixture counts escape bytes, whitespace and UTF-8 code-point
starts. The CSV fixture counts quotes, separator bytes and line-ending
bytes. Each statistic originally reads the full buffer in its own loop.

The transform matches adjacent counts with the same base and loop bound.
Each block now feeds every predicate from one SIMD load. The matcher
checks that each block's predicate depends only on that block and
constants. Nonzero initial counts, final cursors, the order of output
writes, and traps are preserved. The optimizer skips shared memory.
Bit masks based on arbitrary byte values use their original sign-bit
count unless the predicate is proven to generate entire byte masks.

- `AS_SIMD_SCAN_FUSION=1` shares the load and keeps scalar population
  counts for the masks.
- `AS_SIMD_SCAN_FUSION=batch` accumulates whole-byte predicates in SIMD
  lanes, then widens and sums after 128 blocks. The scalar counts handle
  the tail.
- `AS_SIMD_SCAN_FUSION=mixed` counts UTF-8 continuation patterns in two
  GP words while SIMD handles the remaining predicates.
- `AS_SIMD_SCAN_FUSION=batch-shared` also reuses a count when its set of
  byte values is a strict subset of another. In CSV, the separator
  accumulator only counts commas in the loop. The line-ending count is
  added when the batch is flushed.

The x64 and ARM64 speed profiles with an explicit V8, JavaScriptCore or
Wago hint select batching. ARM64 JavaScriptCore also reuses subset counts.
Set `AS_SIMD_SCAN_FUSION=0` to isolate the rewrite. The 24 independent
programs in the original corpus compile to identical Wasm either way.

The handwritten runs test one-pass SIMD and a one-pass schedule with the
continuation count in GP words. The separate SIMD runs compile ordinary
AssemblyScript intrinsics without the transform. The build checks an
independent byte oracle, alternative seeds, live cursors, overlap, exact
memory ends, and out-of-bounds source reads.

## Throughput

Rates are MiB/s of input at 64 KiB, with plain SIMD → automatic in each
cell. The JSON fixture uses Twitter JSON and the CSV fixture uses the
quoted CSV projection.

| Host | Engine | JSON | CSV |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 4,844 → 17,177 | 5,356 → 22,255 |
| M4 Max | JavaScriptCore | 5,162 → 18,577 | 5,774 → 29,910 |
| M4 Max | Wago | 7,831 → 16,514 | 10,090 → 21,410 |
| Ryzen | V8 | 5,248 → 14,308 | 6,920 → 23,386 |
| Ryzen | JavaScriptCore | 8,504 → 12,753 | 8,733 → 23,591 |
| Ryzen | Wago | 4,766 → 13,357 | 7,045 → 17,460 |

On M4, the automatic 64 KiB JSON scan reached 1.84×, 1.32×, and 1.76×
the handwritten batched loop on V8, JavaScriptCore, and Wago. On CSV,
it reached 1.30×, 1.11×, and 1.19× respectively. The same JSON-only
comparison on Ryzen reached 2.74×, 1.45× and 1.27×. For Ryzen CSV the
automatic schedule reached 2.14×, 0.81× and 0.94× the handwritten batch
on V8, JavaScriptCore and Wago. The mixed GP/SIMD
scan improved M4 V8 JSON from 6,416 to 7,614 MiB/s over the fused
per-vector counts. The batched SIMD loop reached 17,177 MiB/s.
[Raw measurements](results).

## Reproduce

Use AssemblyScript 0.28.20 and the
[pinned Twitter JSON](../README.md#build-the-24-standalone-programs).
The CSV fixture projects the same tweet data into quoted CSV rows with
CRLF line endings. Build the [Wago stream runner](../stream-order#reproduce)
at revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set
`WAGO_STREAM_RUNNER` to its path.

```sh
npm run build:transform
arch=x64
sh corpora/text-statistics/build.sh "$arch-v8" "$arch-jsc" "$arch-wago"
node corpora/text-statistics/csv.mjs build/twitter.min.json build/text-statistics/tweets.csv

input=build/twitter.min.json
results=build/text-statistics/results/json
python3 ~/benchmark-lock.py --wait --owner 'as-simd: text statistics' -- \
  sh corpora/text-statistics/measure.sh "$arch" "$input" "$results" "${WAGO_STREAM_RUNNER:-}"
node corpora/text-statistics/report.mjs build/text-statistics "$input" "$results"
```

Use `arch=arm64` on Apple Silicon. For CSV, use
`build/text-statistics/tweets.csv` as the input and
`build/text-statistics/results/csv` as the results directory. The report
checks the input and Wasm hashes as well as the medians from both process
orders.

Pass `hand` as the fifth measurement argument for the batched handwritten
comparison, or `shared` for the nested byte-class sweep on ARM64 JavaScriptCore.
