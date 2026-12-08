# BLAKE3 SIMD within one compression block

The blake-as four-chunk path puts one chunk in each vector lane. The
unchanged source still uses scalar compression for short inputs, remaining
blocks and tree merges. This experiment puts the four independent G updates
of a single block in SIMD lanes. It compares packed scalar word loads,
message shuffles, and a shuffle schedule that keeps the second state row
stationary between column and diagonal updates.

The x64 JavaScriptCore profile selects packed word loads and also sends
the two-chunk tail through this compressor. The four-chunk loop is still
used for the main body of long inputs. The optimizer recognizes the pinned
compression sources and constants. It guards linear-memory spans, and
the two-chunk path uses the original routine for aliasing buffers. The
single-block path preserves scalar partial writes when the destination
crosses the end of memory. The caller uses the same hash API.

| Complete hash size, Ryzen JavaScriptCore | Plain SIMD | Prior transform | Handwritten columns and tail | Automatic columns and tail |
| --- | ---: | ---: | ---: | ---: |
| 64 B | 320 | 329 | 381 | 346 |
| 1 KiB | 528 | 544 | 674 | 675 |
| 4 KiB | 355 | 407 | 680 | 676 |
| 64 KiB | 500 | 658 | 535 | 691 |
| 1 MiB | 509 | 674 | 521 | 687 |

Rates are MiB/s of input from the two opposite module orders. The
automatic 4 KiB gain was 1.91× over plain SIMD and 1.66× over the prior
transform. The complete 1 KiB and 4 KiB hashes matched the handwritten
column and tail version within 1%. The same x64 JavaScriptCore binaries
were slower than their matched controls at 4 KiB on V8 and Wago.
Set `AS_SIMD_BLAKE_COLUMNS=0` to isolate the previous transform, or
`AS_SIMD_BLAKE_COLUMNS=block` to test only the single-block rule.
The exploratory M4 recordings had concurrent VM activity and high system
load, so they are archived without an ARM64 profile recommendation.
[Ryzen JavaScriptCore](../../results/hub-blake-columns-auto-bun-forward.jsonl),
[Ryzen V8](../../results/hub-blake-columns-auto-node-forward.jsonl),
[Wago](../../results/hub-blake-columns-auto-wago-forward.jsonl).

## Reproduce

Use AssemblyScript 0.28.20 and a sibling blake-as repository containing
`1b4ce1f73a82524a6a8c42975de998621a0eb56d`. The build checks known digests
and both sides of chunk boundaries. It also compares compressor state,
nonzero counters and flags, aliasing, and partial writes before traps.

```sh
npm run build:transform
python3 corpora/blake3/columns/build.py ../blake-as
```

Build `corpora/blake3/wago.go` against Wago revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_RUNNER` to its
path. Use `columns` for the first handwritten comparison and
`columns-auto` for the automatic and two-chunk comparisons.

```sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: BLAKE3 column and tail comparison' -- \
  sh corpora/blake3/columns/measure.sh build/blake-columns build/blake-columns/results hub "$WAGO_RUNNER" columns-auto
node corpora/blake3/report.mjs build/blake-columns corpora/results/hub-blake-columns-auto-bun
```
