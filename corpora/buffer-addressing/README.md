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

## Handwritten schedules

The 64 KiB rates are geometric means across the five programs. The two
columns for each engine come from the same paired comparison.

| Host | Runtime | Current as-simd, MiB/s | End-relative SIMD, MiB/s | Ratio at 1 MiB |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 43,931 | 29,495 | 0.94× |
| M4 Max | JavaScriptCore | 57,304 | 56,227 | 1.00× |
| M4 Max | Wago | 26,397 | 29,648 | 1.05× |
| Ryzen 7 7800X3D | V8 | 43,055 | 43,324 | 1.06× |
| Ryzen 7 7800X3D | JavaScriptCore | 43,529 | 42,976 | 0.97× |
| Ryzen 7 7800X3D | Wago | 25,935 | 23,296 | 0.91× |

The four handwritten modules used the same buffer phase in memory. The
allocator could place buffers at a different phase in the plain and
transformed modules. The M4 ran on battery with a background VM. Compare
the handwritten schedules directly to isolate address induction.
[M4 raw samples](hand-results/arm64), [Ryzen raw samples](hand-results/x64).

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

Pass `auto` after the Wago runner path to compare the transform's
four- and eight-vector end-relative schedules against the handwritten
version. In an ordinary build, set `AS_SIMD_GROUPED_STORES=end4`
or `AS_SIMD_GROUPED_STORES=end8` to select either experimental schedule.
Both preserve the original cursors and count at the start of the tail.
