# Packing fingerprint helpers selected at compile time

The SIMD-free transform resolves integer `--use` flags when it analyzes
a vector helper. It can follow known return guards, select a known
conditional result, and pass the resulting lanes directly to the packed
store. The caller still evaluates its arguments in order. An imported or
local name that shadows a flag keeps its original meaning. Splats of
64-bit constants keep the full bit pattern across signed and unsigned casts.

[The fingerprint corpus](fingerprint.ts) combines a luma or PCM output
with a digest of the same input. In the ARM64 V8 SWAR build with
`HAND=1` and `SHIFTED=0`, allocator instrumentation counted the
following temporary objects per 64 KiB operand. The three columns are
successive builds of the same source.

| Kernel | Previous conditional-local lowering | With cast folding | With helper branches packed |
| --- | ---: | ---: | ---: |
| `previewFingerprint` | 24,576 | 8,192 | 0 |
| `mixFingerprint` | 20,480 | 12,288 | 0 |

The check also compares the multiply-and-rotate form selected by
`SHIFTED=3` against SIMD on disjoint and overlapping buffers.

```sh
npm run build:transform
node corpora/map-fanout/check-helper-branches.mjs
```

## Paired throughput run

The build prepares stock SIMD, SWAR with helper branch folding disabled,
and SWAR with helper branch folding enabled. The timed batch runs both
module orders for V8 and JavaScriptCore and rotating profiles for Wago.

```sh
sh corpora/map-fanout/build-helper-branches.sh arm64
root=build/map-fanout/fingerprint-helpers
export WAGO_STREAM_RUNNER="$root/wago-build/wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed fingerprint helpers' -- sh -eu -c '
root=build/map-fanout/fingerprint-helpers
for engine in v8 jsc wago; do
  sh corpora/map-fanout/measure.sh arm64 "$engine" "$root/input.bin" "$root/results" --fingerprint-helpers 65536 1048576
done'
node corpora/map-fanout/report.mjs "$root/input.bin" "$root/results" --fingerprint-helpers
```
