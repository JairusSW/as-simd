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

The handwritten runs test one-pass SIMD and a one-pass schedule with the
continuation count in GP words. The separate SIMD runs compile ordinary
AssemblyScript intrinsics without the transform. The build checks an
independent byte oracle, alternative seeds, live cursors, overlap, exact
memory ends, and out-of-bounds source reads.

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
