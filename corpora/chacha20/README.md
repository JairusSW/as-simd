# Paired ChaCha20 rounds

The original block loop applies 20 half-rounds and chooses the lane
shuffle by round parity. The transform pairs two iterations of a
register-only loop when it recognizes a constant cutoff, a unit
counter increment, and a parity expression. It substitutes each
parity value and lets the compiler fold the branch. An odd initial
counter uses the original loop. An unmatched final iteration also
uses the original loop.

The handwritten comparisons pair rounds within one block or interleave
the corresponding operations of two independent blocks. The two-block
version reacquires the original state at the final addition. Its
bounds and alias checks leave partially overlapping or potentially
trapping calls on the ordered single-block loop.

## M4 Max results

Throughput at 1 MiB, in MiB/s. The plain and handwritten columns each
have their own paired control on the JavaScript engines.

| Runtime | Plain SIMD | Automatic pairing | Handwritten pairing | Handwritten two-block |
| --- | ---: | ---: | ---: | ---: |
| V8 | 506 | 520 | 525 | 797 |
| JavaScriptCore | 495 | 509 | 520 | 777 |
| Wago | 341 | 436 | 436 | 707 |

Automatic pairing matches handwritten pairing and improves Wago over
its paired control by 27%. It is within 1% of its paired control on
V8 and JavaScriptCore. The two-block schedule improves over its paired
control by 51% on V8, 50% on JavaScriptCore, and 107% on Wago. Across
1 KiB, 64 KiB, and 1 MiB, the two-block gains are 48–51%, 47–50%, and
88–107% respectively. The Mac ran on battery.
[Summary](results/arm64-summary.jsonl), [raw samples](results/arm64.tar.gz).

Automatic pairing is an experiment enabled with
`AS_SIMD_ALTERNATING_ROUNDS=1`.

## Reproduce

Use AssemblyScript 0.28.20 and the [pinned Twitter benchmark
input](../README.md#build-the-24-standalone-programs). Rebuild the
[Wago stream runner](../stream-order#reproduce) against revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
node corpora/chacha20/rounds-build.mjs "$arch"
out=build/chacha-rounds/results/$arch
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ChaCha20 rounds' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json \
  "$out" "$WAGO_STREAM_RUNNER" --chacha-rounds 1024 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

The build checks 4,096 keystream blocks against OpenSSL, compares bytes
written before traps, and exercises overlap, nonzero initial counters,
and odd cutoffs.
