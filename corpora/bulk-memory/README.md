# Backward SIMD copies and fills

The transform folds descending 16-byte copy loops into
`memory.copy` and byte fills into `memory.fill`. It recognizes
pre-decremented indices, post-decremented indices, and pointers
that step backward before each access.

The bulk path requires at least 1 KiB, complete in-bounds spans,
and a direction that agrees with memmove. The original loop
handles overlap that would propagate overwritten bytes, possible
traps, and wrapped addresses. The final condition check preserves
post-decremented counters and other live values. Shared memory
and builds without bulk-memory retain the existing loops.

## Apple M4 Max

These are MiB/s at 1 MiB. Each cell gives plain SIMD /
automatic bulk lowering / handwritten bulk operations.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Backward copy | 52,258 / **80,117** / 78,474 | 53,979 / **79,134** / 77,487 | 36,999 / **55,242** / 55,504 |
| Pre-decrement copy | 53,016 / **80,013** / 77,610 | 50,324 / **77,813** / 76,962 | 39,687 / **56,280** / 55,983 |
| Backward cursor copy | 57,775 / **80,419** / 78,307 | 53,620 / **80,249** / 79,233 | 42,811 / **56,652** / 55,710 |
| Backward byte fill | 52,991 / **120,751** / 122,032 | 59,202 / **118,619** / 120,085 | 49,293 / **73,613** / 73,698 |

At 64 KiB, the automatic builds reached **1.86–2.37×** plain
SIMD. At 1 MiB they reached **1.32–2.28×** and stayed within
about 3% of handwritten bulk operations. The M4 Max ran on
AC power with a background VM and Docker activity.
[Raw samples for both sizes](results/reverse-arm64)

Both target builds checked partial overlap in both directions,
exact aliases, unaligned buffers, wrapped lengths, return values,
and every write before a boundary trap. ARM64 V8, JavaScriptCore,
and Wago select the rewrite at `-O3`. The build checks that
these defaults emit the measured Wasm byte for byte.

## Reproduce

Use the [pinned Twitter fixture](../README.md#build-the-24-standalone-programs)
and a [stream runner](../stream-order#reproduce) built from this
checkout against Wago revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
sh corpora/bulk-memory/build-reverse.sh arm64
export AS_SIMD_HALFWORD_SUITE=reverse-bulk
out=build/reverse-bulk/results
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: backward bulk memory' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Set `AS_SIMD_REVERSE_BULK=0` to disable the rewrite or `1`
to test it on another target.

## The same loops without Wasm SIMD

The ARM64 fallback recognizes the loops before vector operations
are translated into packed words. It emits a single bulk operation
for the same in-bounds spans, then publishes the saved high word
that the final load or splat would have left for the fallback API.
The resulting Wasm validates with SIMD disabled.

At 1 MiB, each cell gives previous fallback / automatic bulk
lowering in MiB/s. The other two copy forms are in the capture.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Backward copy | 29,847 / **78,782** | 9,404 / **80,261** | 24,446 / **61,886** |
| Backward byte fill | 598 / **118,024** | 702 / **119,893** | 477 / **72,092** |

Across the three copy forms, the 1 MiB speedups were **2.38–8.53×**
over the previous fallback. Byte fill gained **151–197×** by
skipping the boxed vector created on each old fallback iteration.
All four kernels were within 3% of the previous fallback at
256 bytes. At 1 MiB the automatic code reached **1.38–2.21×**
the plain SIMD loops. The M4 Max ran on AC power with an
active background VM. [Raw samples](results/reverse-word-arm64)

At `-O3`, the ARM64 V8, JavaScriptCore, and Wago profiles produce
the measured SIMD-free Wasm byte for byte. Build with
`sh corpora/bulk-memory/build-reverse.sh arm64 reverse-word-bulk`.
Use `AS_SIMD_HALFWORD_SUITE=reverse-word-bulk`, pass buffer sizes
`256 65536 1048576`, and save results under
`build/reverse-word-bulk/results` in the commands above. Use
`AS_SIMD_REVERSE_WORD_BULK=0` to disable the SIMD-free rewrite
or `1` to try it on another target.
