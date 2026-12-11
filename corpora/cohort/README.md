# Current 24-program comparison

This sweep builds the full 24-program application corpus from one revision
of the transform. Each runtime uses its architecture and engine profile at
`-O3`. The plain and handwritten SIMD builds use the same AssemblyScript
version and optimization level. Each program has the same input span in all
three profiles. The build compares exported results and output memory.

The sweep measures 64 KiB and 1 MiB buffers on V8, JavaScriptCore, and Wago.
Each pair runs in both module orders. The report verifies the input bytes,
module hashes, sample medians, and all 24 kernel names before calculating
MiB/s, ratios, and counts meeting the 1.3× and 1.5× goals. JavaScript rates
against plain SIMD and handwritten SIMD come from separate pairs.

## M4 Max results

Throughput is the geometric mean of the 24 individual rates, in MiB/s. The
64 KiB and 1 MiB sizes refer to the input span for each call. The JavaScript
runs used Node 26.4.0 and Bun 1.4.0 with the host on AC power and background
VM activity. The raw receipts include a process snapshot for each run.

| Engine | Input | Plain SIMD | Handwritten | as-simd | At least 1.5× plain |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,180 | 27,369 | 53,425 | 11 of 24 |
| V8 | 1 MiB | 19,300 | 25,229 | 45,809 | 11 of 24 |
| JavaScriptCore | 64 KiB | 18,678 | 34,057 | 61,205 | 20 of 24 |
| JavaScriptCore | 1 MiB | 17,900 | 27,308 | 46,722 | 11 of 24 |

[V8 rates for all 24 programs](results/arm64/v8-summary.jsonl),
[JavaScriptCore rates for all 24 programs](results/arm64/jsc-summary.jsonl),
[raw samples and module manifest](results/arm64).

## Reproduce

Use AssemblyScript 0.28.20, Node, Bun, and the
[Wago runner](../stream-order#reproduce) built against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Set `arch` to `arm64` or `x64`.

```sh
npm run build:transform
mkdir -p build
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
node corpora/cohort/build.mjs "$arch"
out=build/current-cohort/results-$arch
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: current cohort $engine" -- sh corpora/cohort/measure.sh "$arch" build/twitter.min.json "$out" "$engine" "$WAGO_STREAM_RUNNER"
  node corpora/cohort/report.mjs "$arch" build/twitter.min.json "$out" "$engine"
done
```

Use the host's handoff interval between engine runs where required.
