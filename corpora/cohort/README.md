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
