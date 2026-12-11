# Addressing for SIMD buffer loops

Five programs process PCM mixes, PCM residuals, luma blends, bitmap difference
and RAID parity. The handwritten variants compute four vector results before
writing any of them. They vary the address induction while keeping the SIMD
operations and source data fixed.

- `cursor` increments every pointer and decrements a group count.
- `index` keeps the starting pointers fixed and shares one advancing index.
- `end` precomputes the end pointers and increments a negative byte displacement toward zero.
- `aligned` peels up to three vectors to align stores to a 64-byte boundary, then uses the cursor loop.

All variants preserve forward iteration order and check the full spans and
overlap before running the grouped loop. The fallback is the original loop.
The build compares outputs, tails, overlaps, unaligned addresses and partial
writes before traps against plain SIMD.

## Reproduce

Use the [pinned compiler and Twitter fixture](../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../stream-order#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
dir=build/buffer-addressing
sh corpora/buffer-addressing/build.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: buffer addressing schedules' -- \
  sh corpora/buffer-addressing/measure.sh "$arch" "$dir" build/twitter.min.json \
  "$dir/results" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$dir/results"
```

Use `arch=x64` for AMD64. The report verifies the two module orders,
the fixture and module hashes, and all nine timing samples. Rates are
MiB/s of source input, counting one vector per loop iteration.
