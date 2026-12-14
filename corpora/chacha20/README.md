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

The transform also derives the two-block schedule from the original
loop. It checks that the round body only updates vector locals, resolves
the parity branch for each half-round, and duplicates the state. It
issues each operation for both blocks before moving to the next operation.
The guarded path needs a complete in-bounds span and either disjoint
buffers or exact in-place operation. It reloads the original vector only
at its corresponding output slot, reducing the live vector state. The
original single-block order handles the tail and any span that fails
the guard.

## M4 Max results

The automatic two-block schedule reached these throughput rates at
1 MiB. The control is the previous as-simd profile. A separate direct
pair compares automatic with handwritten two-block interleaving.

| Runtime | Control (MiB/s) | Automatic (MiB/s) | Automatic vs control | Automatic vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 542 | 809 | 1.49× | 1.003× |
| JavaScriptCore | 555 | 822 | 1.48× | 1.007× |
| Wago | 356 | 713 | 2.00× | 0.993× |

Plain SIMD and the control were within 1% at 1 MiB. At 1 KiB, 64 KiB,
and 1 MiB, the automatic schedule stayed within 2% of handwritten
throughput on all three runtimes. These paired runs used battery power
with background VM and desktop activity. The archive includes both
process orders, binary hashes and host snapshots.
[Summary](results/interleave-arm64-summary.jsonl), [raw samples](results/interleave-arm64.tar.gz).

### Round pairing experiment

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

## Four-block transposition on ARM64

The optimizer recognizes lane-local 32-bit arithmetic and constant
permutations of whole 32-bit lanes in the paired round body. It transposes
four input blocks so each SIMD lane holds the same ChaCha20 word from a
different block. The diagonal permutations then change which vector local
the next operation reads. The layout must return to its initial order at
the round-loop backedge. When the removed shuffles cover the transpose
cost, the optimizer restores the original layout once at the output.

The width sweep compared automatic groups of two, three, and four blocks
and both one and two round pairs per backedge. At 1 MiB, the ordinary
four-block schedule reached 1,396, 1,394, and 1,104 MiB/s on V8,
JavaScriptCore, and Wago. Transposing the four blocks raised those rates to
1,503, 1,489, and 1,436 MiB/s with one round pair, and to 1,504, 1,512,
and 1,442 MiB/s with two. JavaScriptCore favored one pair at 64 KiB.
[Width sweep samples](results/widths-arm64.tar.gz).

At `-O3`, ARM64 V8 and Wago select two transposed round pairs per
backedge. JavaScriptCore selects one. All three retain the two-block
schedule for short calls and the remaining complete blocks. The original
loop preserves byte order and trap behavior for potentially aliasing or
out-of-bounds spans. Select the previous default with
`AS_SIMD_INTERLEAVE_ROUNDS=1`, or disable block interleaving with
`AS_SIMD_INTERLEAVE_ROUNDS=0`. For round pairing in isolation, also use
`AS_SIMD_ALTERNATING_ROUNDS=1`.

### Selected schedule versus handwritten transposition

The rates below are MiB/s at 1 MiB on M4 Max. Each JavaScript baseline
comes from a separate paired process. The Wago rows use one process per
module order. At 128 bytes, the selected default and the previous
two-block profile were within 1% on all three engines. At 64 KiB the
selected default was within 1% of handwritten on both JavaScript engines
and 5.7% behind on Wago. Host snapshots record virtualization and indexing.
[Selected-schedule samples and host snapshots](results/transpose-arm64.tar.gz).

| Runtime | Stock SIMD | Previous as-simd | Selected as-simd | Gain vs. previous | Selected / handwritten |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 581 | 864 | 1,448 | 1.68× | 1,405 / 1,410 |
| JavaScriptCore | 568 | 862 | 1,431 | 1.66× | 1,450 / 1,446 |
| Wago | 375 | 735 | 1,427 | 1.94× | 1,427 / 1,444 |

## Reproduce

Use AssemblyScript 0.28.20 and the [pinned Twitter benchmark
input](../README.md#build-the-24-standalone-programs). Rebuild the
[Wago stream runner](../stream-order#reproduce) against revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
node corpora/chacha20/rounds-build.mjs "$arch"
out=build/chacha-rounds/results/interleave-$arch
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ChaCha20 block interleaving' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json \
  "$out" "$WAGO_STREAM_RUNNER" --chacha-interleave 1024 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

To reproduce the width sweep, pass `arm64 widths` to `rounds-build.mjs`
and use `--chacha-widths` in the measurement command. To compare the
current defaults directly with a handwritten transposed implementation,
pass `arm64 transpose` and measure under the shared lock.

```sh
node corpora/chacha20/rounds-build.mjs arm64 transpose
root=build/chacha-transpose
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ChaCha20 transposed rounds' -- \
  sh corpora/stream-cursors/measure-tiles.sh arm64 build/twitter.min.json \
  "$root/results" "$root/wago-runner/wago" --chacha-transpose 128 1024 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results"
```

The build checks 4,096 keystream blocks against OpenSSL, compares bytes
written before traps, and exercises overlap, nonzero initial counters,
and odd cutoffs. The transposition build checks that the selected default
emits the same Wasm as the matching explicit preset and that its main
round loop contains no whole-lane rotation. To reproduce the round-pairing
experiment, change the measurement switch to `--chacha-rounds`.
