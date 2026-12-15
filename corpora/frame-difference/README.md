# Frame and PCM residuals

The kernels produce an unsigned residual plane from two signed PCM
or unsigned image planes. The source widens each vector half, subtracts,
takes the absolute value, and narrows back to the original lane width.

Plain Wasm SIMD has byte and halfword min and max instructions. The
native as-simd pass replaces the widening sequence with max minus
min. The SIMD-free rule also recognizes that direct form over
captured vector locals. It subtracts each full 64-bit word and recovers
the incoming and outgoing borrow of every lane. A magnitude needs a
one-unit correction when those borrow bits differ. The
corrected magnitude fits in the lane, so the final add cannot carry
into a neighbor.

The corpus checks all 65,536 byte pairs for each signedness and
halfword pairs across the full input range against a scalar oracle.
Separate cases cover equal, overlapping and unaligned buffers,
accesses that trap, and the writes preceding a trap. The optimized
fallback validates with SIMD disabled. The code-shape check confirms
that its four exported loops have no calls.

```sh
npm run build:transform
sh corpora/frame-difference/build.sh
arch=arm64
root=build/word-residuals
sh corpora/frame-difference/swar.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
atock -t bench -d 'as-simd: frame and PCM residual schedules' -- \
  sh corpora/frame-difference/swar.sh "$arch" measure build/twitter.min.json "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results/$arch"
```

The timing runs use AssemblyScript 0.28.20, the
[pinned Twitter input](../README.md#build-the-24-standalone-programs),
64 KiB and 1 MiB inputs at phase zero, and both module orders.
`plain` is the original SIMD source, `polyfill` applies only SIMD-free
lowering, `control` uses the previous SIMD-free optimizer, `hand`
uses independent packed AS, and `auto` adds the residual fusion.
`AS_SIMD_WORD_ABS_DIFF=0` selects the control.

## M4 Max throughput

Rates are input MiB/s at 1 MiB, expressed as geometric means across the
four residual kernels. The JavaScript comparisons use matched pairs with
the previous optimizer. A separate pair measures auto against handwritten
SWAR. The benchmark modules produced by the new ARM64 defaults match the
timed opt-in modules byte for byte.

| Runtime | Plain SIMD | Direct polyfill | Handwritten SWAR | Automatic SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 34,275 | 51 | 9,366 | 9,623 |
| JavaScriptCore | 23,947 | 62 | 9,884 | 10,516 |
| Wago | 16,376 | 40 | 7,049 | 7,609 |

At 1 MiB the automatic fallback was 167–194× faster than the previous
optimized fallback. The unsigned kernels were within 4% of handwritten
SWAR and the signed kernels gained 10–14% in direct comparisons.
Native SIMD had the highest throughput on all four kernels. The ARM64
V8, JavaScriptCore, and Wago speed profiles enable fusion by default
when SIMD is disabled. Other profiles can enable it with
`AS_SIMD_WORD_ABS_DIFF=1`.

The M4 ran on AC power with background VM and media-analysis activity.
To replay the samples, unpack the archive and use the extracted
`results/arm64` directory in the report command above.
[Both sizes and all rates](results/arm64.jsonl),
[raw samples and module hashes](results/arm64.tar.gz).

## Opposite saturated differences

[The alternative source](saturated.ts) ORs the two directions of
unsigned saturating subtraction. At most one direction is nonzero in
each lane, so the transform computes one packed absolute difference.
It also recognizes the shared sign-bit XOR that puts signed PCM inputs
into unsigned order and handles it directly in the signed word helper.

On ARM64 with the V8 profile, fusion with guarded subtraction cut the
64-bit arithmetic and bitwise instructions in each loop from 62 to 34
for unsigned input and from 66 to 34 for signed input. With whole-word
subtraction, those counts fall to 26 and 30 respectively. The four
optimized loops have no calls. The corpus checks the stock SIMD, unfused
SWAR, handwritten SWAR, and automatic SWAR implementations against
the same scalar oracle.

Use `AS_SIMD_RESIDUAL_SATURATED=1` with both the build and measurement
commands above. This selects the saturated-difference source and
writes the modules and measurements under `build/word-residuals-saturated`.

## Compare-and-select and 32-bit residuals

[The compare-and-select source](selected.ts) chooses between `x - y`
and `y - x` using a signed or unsigned lane comparison. Both directions
agree on equal lanes, so the strict and inclusive comparisons yield the
same magnitude. Native fusion turns the expression into lane max minus
lane min while keeping the original input loads in order. The SIMD-free
fusion uses the packed borrow correction for 8-, 16-, and 32-bit lanes.
The signed 32-bit kernel also exercises the direct extrema-subtract form.
The result uses the full unsigned width, including the distance between
the smallest and largest signed values.

Use `AS_SIMD_RESIDUAL_SELECT=1` with the build and measurement commands
and set `root=build/word-residuals-select`. This also builds a `native`
variant, which uses `AS_SIMD_SELECTED_DIFFERENCES=1` to enable the native
comparison rewrite. The `auto` variant uses SIMD-free fusion and the
32-bit handwritten references use independent scalar comparisons.
