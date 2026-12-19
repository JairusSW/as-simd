# BLAKE3 SIMD within one compression block

The blake-as four-chunk path puts one chunk in each vector lane. The
unchanged source still uses scalar compression for short inputs, remaining
blocks and tree merges. This experiment puts the four independent G updates
of a single block in SIMD lanes. It compares packed scalar word loads,
message shuffles, and a shuffle schedule that keeps the second state row
stationary between column and diagonal updates.

The x64 JavaScriptCore profile selects packed word loads and also sends
the two-chunk tail through this compressor. The four-chunk loop is still
used for the main body of long inputs. The single-block pass proves that
each group contains four independent wrapping add, XOR, and rotate chains.
It derives the message selection, rotate distances, and lane permutations
from the scalar code. It reads the full input before storing and uses the
scalar path when the destination can trap partway through a write.
The separate two-chunk tail still matches pinned sources and uses the
original path for aliasing buffers. The caller uses the same hash API.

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
atock -t bench -d 'as-simd: BLAKE3 column and tail comparison' -e 10m -- \
  sh corpora/blake3/columns/measure.sh build/blake-columns build/blake-columns/results hub "$WAGO_RUNNER" columns-auto
node corpora/blake3/report.mjs build/blake-columns corpora/results/hub-blake-columns-auto-bun
```

## Relocated whole-batch source proof

The whole-batch rewrite now finds the pinned compressor, two-chunk compressor,
and constants through the hasher's parsed imports. Renaming the hasher file or
moving the package keeps the rewrite available when those operations are
unchanged. Altering the hasher or an imported dependency disables it.

`check-relocated-batch.mjs` verifies that decision from the archived
blake-as source at `1b4ce1f7`. The runtime check compiles the shipping
ARM64 Wago profile at the original and renamed paths plus a disabled
control; the two tuned function bodies agree, while
digests and trap outcomes agree with the disabled control across tails,
overlap, and memory boundaries. Both checks run through
`check-structural.mjs`. The [11 KiB source archive](pinned-blake-as-1b4ce1f7.tar.gz)
includes its MIT license and has SHA-256
`d866c159c0085f96986e2285ad18641ae967741fa52cec4c339236c8c6abca0d`.

## Structural column qualification

The standalone [AssemblyScript mixer](arx.ts) uses different rotations,
message operands, and lane permutations from BLAKE3. The optimizer keeps
a row in its current lane order across consecutive mixers when their
dependencies agree. The corpus checks complete outputs, overlapping
buffers, traps, and partially written destinations. It rejects a mixer
with a cross-lane dependency or a changed output stride and validates
the SIMD-free build separately.

At `54a74be9`, the pinned BLAKE3 hasher rebuilt to the same Wasm as
`b9fc997f` with AssemblyScript 0.28.21 for V8, JavaScriptCore, and Wago
on ARM64 and AMD64. The [Wasm hashes](structural-results/defaults.json)
cover the complete entry and its exported compression function.

| Ryzen 5950X | Baseline MiB/s | Automatic MiB/s | Speedup |
| --- | ---: | ---: | ---: |
| Standalone mixer, V8 | 1,563 | 1,886 | 1.21× |
| Standalone mixer, JavaScriptCore | 1,145 | 1,629 | 1.42× |
| BLAKE3 at 4 KiB, JavaScriptCore | 280 | 504 | 1.80× |

The JavaScriptCore BLAKE3 baseline is stock SIMD. The handwritten
columns and tail ran at 498 MiB/s. Under V8 and Wago, the same JavaScriptCore
Wasm ran at 725 and 689 MiB/s versus stock SIMD at 778 and 688 MiB/s.
The diagnostic runs use the JavaScriptCore profile. The V8 and Wago
defaults select other schedules.
[Raw samples and reports](structural-results).

```sh
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/blake3/columns/check-structural.mjs
  wasm-tools validate --features all,-simd,-relaxed-simd build/arx-structural/portable.wasm
  python3 corpora/blake3/columns/build.py ../blake-as
'
atock -t build -- env GOTOOLCHAIN=go1.27.4 GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
  sh corpora/json-as/digit-runs/build-wago.sh build/arx/wago-amd64 corpora/blake3/wago.go
```

Stage the built modules, Wago runner, and the referenced benchmark
scripts on Ryzen at their existing relative paths. Run both commands
in one `atock --on remote -t bench` hold. The capture used CPU 2 and
the baseline x64 Bun build.

```sh
results=build/arx/results/ryzen
taskset -c 2 sh corpora/blake3/columns/measure.sh build/blake-columns \
  "$results" ryzen build/arx/wago-amd64/wago columns-auto
for runtime in node bun; do
  for order in forward reverse; do
    taskset -c 2 "$runtime" corpora/blake3/columns/measure-arx.mjs build/arx-structural "$order" \
      > "$results/arx-$runtime-$order.jsonl"
  done
done
node corpora/blake3/columns/report-arx.mjs build/arx-structural "$results"
node corpora/blake3/report.mjs build/blake-columns "$results/ryzen-blake-columns-auto-bun"
```

## Exact whole-chunk batches

For the pinned one-shot blake-as entry point, the stock streaming logic
reserves part of the input for finalization. An exact two- or four-chunk
hash can finish every leaf with the existing parallel compressor, then
compute the root directly from the resulting chaining values. The x64 V8
and Wago profiles select this path for exactly 2 KiB and 4 KiB. Its guard
requires complete input and output spans past the library's static scratch
buffers. Other lengths and buffers use the existing path. This currently
matches the pinned unkeyed one-shot implementation and all three compression
dependencies before changing it.

| Ryzen 7 7800X3D, MiB/s | Bytes | Plain SIMD | Upstream SWAR | Transform control | Handwritten batch | Automatic batch |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 2 KiB | 905 | 897 | 892 | 1,085 | 1,086 |
| V8 | 4 KiB | 976 | 894 | 963 | 2,025 | 2,027 |
| Wago | 2 KiB | 783 | 803 | 784 | 1,021 | 1,021 |
| Wago | 4 KiB | 916 | 836 | 914 | 1,800 | 1,805 |
| JavaScriptCore | 2 KiB | 517 | 513 | 518 | 265 | 267 |
| JavaScriptCore | 4 KiB | 350 | 518 | 351 | 513 | 516 |

The JavaScriptCore diagnostic ran the Wago-targeted binaries. The x64
JavaScriptCore profile keeps the column schedule above. The same study
tested gathering each message word with one shuffle or with scalar lane
loads. Neither variant gave a consistent throughput gain. At 1 MiB,
the exact-batch optimization changed throughput from 1,944 to 1,948 MiB/s
on V8 and from 2,106 to 2,081 MiB/s on Wago.

Use `AS_SIMD_BLAKE_BATCH=0` to compare with the previous transform.
Build with the same AssemblyScript and blake-as revisions as above.
The second argument selects the x64 engine profile. Use `wago` for
the archived JavaScriptCore diagnostic and `v8` for the V8 receipts. Correctness checks include
sequential hashes, overlapping output, out-of-bounds spans, and changes to
the recognized source or its dependencies.

```sh
npm run build:transform
python3 corpora/blake3/columns/build-transpose.py ../blake-as wago
atock -t bench -d 'as-simd: BLAKE3 exact batches' -e 10m -- \
  sh corpora/blake3/columns/measure.sh build/blake-transpose build/blake-transpose/results hub "$WAGO_RUNNER" transpose
node corpora/blake3/report.mjs build/blake-transpose corpora/results/hub-blake-transpose-wago
```

[Ryzen Wago](../../results/hub-blake-transpose-wago-forward.jsonl),
[Ryzen V8](../../results/hub-blake-transpose-v8-forward.jsonl),
[Ryzen JavaScriptCore diagnostic](../../results/hub-blake-transpose-bun-forward.jsonl).

## Whole four-chunk subtrees

The longer batch pairs each set of four leaf chaining values and merges
their subtrees as groups. It holds the final group until the root call,
which applies the root flag. The experiment covers exact multiples of
4 KiB starting at 8 KiB. The handwritten comparison walks the same tree
depth first. Both are checked against the existing unkeyed hash,
including published digests, non-power-of-two lengths, overlapping
outputs and buffer-boundary traps.

The x64 V8 and Wago profiles select the longer batch. Use
`AS_SIMD_BLAKE_BATCH=tree` to compare it on other profiles, or
`AS_SIMD_BLAKE_BATCH=1` to keep the 2 KiB and 4 KiB batching alone.

On Ryzen V8 at 8 KiB the longer batch reached **2,078 MiB/s**,
**1.52× plain SIMD**, **1.40× the matched control**, and
**1.01× handwritten**. At 12 KiB it reached **2,072 MiB/s** and
**1.35× plain SIMD**. The two modules ran within 5% of each other
with one byte added or removed at the 8 KiB boundary. By 1 MiB
the longer batch was within 1% of the matched control.
[Ryzen V8 timings](tree-results).

At 8 KiB on M4 Max the same rule reached **1,844 MiB/s on V8**,
**1,014 MiB/s on JavaScriptCore**, and **1,435 MiB/s on Wago**.
That is **1.32×, 1.26×, and 2.10× plain SIMD**, respectively.
Each engine was within 1% of the handwritten tree at that size.
[M4 timings](tree-results).

Ryzen Wago reached **2,075 MiB/s at 8 KiB**, **1.98× plain SIMD**
and **1.97× the matched control**. At 12 KiB it reached
**2,108 MiB/s** and **1.39× plain SIMD**. The older column-based
JavaScriptCore default is separate. Its diagnostic run here used
the same shorter-batch control as the other engines.
[Ryzen Wago and JavaScriptCore timings](tree-results).

```sh
npm run build:transform
arch=x64
engine=wago
out=build/blake-tree/results-$arch
python3 corpora/blake3/columns/build-transpose.py ../blake-as "$engine" tree "$arch"
atock -t bench -d 'as-simd: BLAKE3 whole subtrees' -e 10m -- \
  sh corpora/blake3/columns/measure-tree.sh "$arch" "$engine" "$out" "$WAGO_RUNNER"
node corpora/blake3/report.mjs "build/blake-tree/$arch-$engine" "$out/$arch-$engine" batch-tree
```

Set `engine=v8` or `engine=jsc` for Node or Bun, or `arch=arm64`
on Apple Silicon.

## Partial final chunk

The `AS_SIMD_BLAKE_BATCH=partial` experiment also handles a final group
with three full chunks and any nonempty partial fourth chunk. Each SIMD
lane keeps its own counter and end flag. The fourth lane reads a padded
scratch block at the end of its input and saves its chaining value
while the other three lanes finish. Only the last partial block needs
copying. The tree still applies the root flag after the relevant
chaining values have been combined.

The handwritten comparison uses the two-lane kernel for the first two
chunks of the final group and scalar compression for the remaining
two. The build checks the automatic and handwritten digests against
both upstream implementations for every partial fourth-chunk length.
It also exercises overlaps and exact memory boundaries.

In the tree commands above, use `partial` in place of `tree` for the
build mode and pass `partial` after the runner path when measuring.
The build directory becomes `build/blake-partial`. Pass
`batch-partial` to the reporter for these runs.

The x64 V8 and Wago profiles select the partial batch by default. At 4 KiB
minus one byte it reached **2,063 MiB/s**, **2.02× plain SIMD**
and **2.01× handwritten** on V8. At 8 KiB minus one byte it reached
**2,056 MiB/s**, **1.50× plain SIMD** and **1.51× handwritten**.
M4 Wago reached **1,465 MiB/s** at the latter size, **2.14× plain
SIMD** and **1.34× handwritten**. On Ryzen, Wago reached **1,866 MiB/s**
at 4 KiB minus one byte and **1,971 MiB/s** at 8 KiB minus one byte,
**1.94×** and **1.88×** plain SIMD. The default matched the measured
Wasm byte for byte.
[Partial batch timings](partial-results).

Use `partial-boundary` in place of `partial` to compare the full
batching path against the previous transform with batching disabled.
That suite includes tests just below and above 2 KiB and at the
first eligible partial fourth chunk. Use `batch-partial-boundary`
with the reporter.

On M4 at exactly 2 KiB the unrestricted batch reached **0.91×** the
previous V8 transform, **0.78×** on JavaScriptCore, and **0.94×**
on Wago. At 4 KiB minus one byte it reached **1.83×**, **1.79×**,
and **1.67×** respectively. At 1 MiB the JavaScriptCore result was
**0.78×** the previous transform.
[Boundary samples](partial-boundary-results).

The ARM64 V8 and Wago comparison used `partial-four`, which starts batching
when the fourth chunk is available. The builder checks that the default
and explicit builds produce identical WebAssembly. The JavaScriptCore
experiment also caps batching at 8 KiB. Use `partial-four` as the build
and measurement mode and `batch-partial-boundary` with the reporter.

With the four-chunk guard, M4 V8 and Wago stayed within 0.2% of
their previous transform at exactly 2 KiB. At 4 KiB minus one byte
they reached **1,827 MiB/s** and **1,462 MiB/s** respectively,
**1.83×** and **1.70×** the previous transform. At 8 KiB minus
one byte Wago reached **1,508 MiB/s**, **2.17×** the previous
transform. JavaScriptCore still measured **0.78×** at 1 MiB
with the cap, so its experiment stays opt-in.
[Guarded batch timings](partial-four-results).

## Final three-chunk subtrees

An input can end with two full chunks followed by a third chunk of
1–1,024 bytes. The automatic schedule compresses those three leaves
together and fills the fourth vector lane with zeros. It saves the
short chunk's chaining value when its last block completes and keeps
the two full chunks in the vector loop. The handwritten comparator runs
the first pair in SIMD and the short chunk with the scalar compressor.
Both preserve BLAKE3's root flag and merge preceding complete subtrees.

On M4 Max, rates in MiB/s of input combine the two module orders. Each
cell gives plain SIMD / prior transform / handwritten / automatic.

| Input bytes | V8 | JavaScriptCore | Wago |
| ---: | ---: | ---: | ---: |
| 2,560 | 983 / 980 / 999 / **1,202** | 563 / 590 / 563 / **745** | 821 / 818 / 831 / **988** |
| 3,072 | 992 / 990 / 1,015 / **1,455** | 571 / 605 / 580 / **873** | 852 / 849 / 862 / **1,202** |
| 7,168 | 1,351 / 1,357 / 1,358 / **1,634** | 763 / 876 / 770 / **950** | 1,107 / 1,112 / 1,111 / **1,328** |
| 1,048,576 | 1,756 / 1,776 / 1,774 / **1,813** | 1,020 / 1,288 / 1,026 / **1,023** | 1,455 / 1,479 / 1,458 / **1,459** |

ARM64 V8 selects the three-chunk path alongside the earlier four-chunk
schedule. The default is byte-for-byte identical to the timed candidate.
The Wago candidate slowed down at 7,169 bytes, and the JavaScriptCore
candidate slowed down on long input. Both remain opt-in. The M4 ran on
AC power with background VM activity.
[M4 samples including upstream SWAR](three-results/arm64).

For the build and capture commands above use `three` as the mode,
`build/blake-three` as the output prefix, and `batch-three` with the
reporter. The build checks every length from 2,049 through 3,072 bytes,
longer inputs with preceding subtrees, overlapping output, exact memory
boundaries, and traps. Use `AS_SIMD_BLAKE_BATCH=partial-four` on ARM64 V8
to restore the previous profile. The explicit candidates are
`partial-three-four` on ARM64 V8 and Wago, `partial-three` on AMD64 V8
and Wago, and `three` on JavaScriptCore.

## Filling all four lanes in the two-chunk compressor

The stock two-chunk compressor duplicates its two inputs to fill four
lanes. The transform instead packs two opposite BLAKE3 columns from
both chunks into each vector. Diagonal rounds switch which vector
supplies each state row and swap the two 64-bit halves where needed.
The transform interleaves operations on the two column pairs, keeps
eight message vectors, and writes the two chaining values in the
original order. The rewrite checks the pinned compressor and constants.

The ARM64 JavaScriptCore profile at `-O3` uses this layout for the
two-chunk compressor and sends exact 2 KiB hashes through it before
forming the root. It also speeds up larger hashes that already use
that compressor. M4 Max rates below combine both module orders and
count MiB/s of input.

| Bytes | Plain SIMD | Upstream SWAR | Previous as-simd | Handwritten columns | Automatic |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2,048 | 680 | 682 | 678 | 476 | **930** |
| 2,049 | 503 | 646 | 549 | 477 | **886** |
| 3,072 | 573 | 690 | 611 | 516 | **835** |
| 4,096 | 599 | 694 | 627 | 512 | **793** |
| 1,048,576 | 952 | 653 | 1,256 | 962 | **1,236** |

The automatic 2,049-byte hash reached **1.76× plain SIMD**,
**1.62× the previous transform**, and **1.86× the handwritten columns**.
At 2 KiB, exact batching with the stock two-chunk layout reached 521 MiB/s
on JavaScriptCore. Combining batching with the packed layout reached
930 MiB/s. At that size the combined candidate reached 957 MiB/s on V8
and 743 MiB/s on Wago, compared with 1,051 and 865 MiB/s in their
respective controls. Both runtimes retain their previous profiles.
The M4 ran on AC power with a background VM and desktop activity.
[All sizes, both module orders, and host snapshots](pair-results/arm64).

Set `AS_SIMD_BLAKE_PAIR=0` to restore the earlier JavaScriptCore
profile, or `AS_SIMD_BLAKE_PAIR_HASH=0` to isolate packing from the
exact-2-KiB dispatch. The suite also measures exact batching on its own.
The checks cover full hashes, counter rollover, flags, unaligned
buffers, overlapping output, writes before traps, and source matching.
The ARM64 JavaScriptCore build with `AS_SIMD_BLAKE_PAIR_TAIL=0` emits
the timed binary byte for byte.

```sh
npm run build:transform
arch=arm64
out=build/blake-paired/results/$arch
python3 corpora/blake3/columns/build-paired.py ../blake-as "$arch"
atock -t bench -d 'as-simd: BLAKE3 paired columns' -e 10m -- \
  sh -ec 'for engine in v8 jsc wago; do
    sh corpora/blake3/columns/measure-tree.sh "$1" "$engine" "$2" "$3" pair
  done' sh "$arch" "$out" "$WAGO_RUNNER"
for engine in v8 jsc wago; do
  node corpora/blake3/report.mjs "build/blake-paired/$arch-$engine" \
    "$out/$arch-$engine" batch-pair
done
```

Use the pinned Wago runner above. Set `out` to
`corpora/blake3/columns/pair-results/arm64` when replaying the archive.

## A partial second chunk

Inputs from 1,025 to 2,047 bytes have one full chunk and one partial
chunk. The transform runs their common blocks through the packed
two-chunk compressor and finishes the longer chunk with the existing
scalar compressor. A second schedule runs the extra blocks first so
both chunks finish together. Both pad only the partial final block and
use the actual block length and flags in each lane before forming the
root. The buffer guard preserves the existing handling of scratch
overlap and trapping spans.

M4 Max JavaScriptCore throughput, in MiB/s of input:

| Bytes | Plain SIMD | Previous as-simd | Handwritten columns | Scalar prefix | Scalar suffix |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,280 | 656 | 655 | 465 | 731 | **739** |
| 1,536 | 667 | 664 | 469 | 813 | **814** |
| 1,792 | 674 | 670 | 471 | 876 | **876** |
| 2,047 | 672 | 673 | 470 | 921 | **920** |
| 2,048 | 684 | 937 | 478 | 936 | **941** |

The ARM64 JavaScriptCore profile selects the scalar suffix at `-O3`.
At 2,047 bytes it was **1.37×** the previous transform and **1.96×**
handwritten columns. At 1,536 bytes it was **1.23×** the previous
transform in the combined run. At 1 MiB the new and previous profiles
were within 0.4% on JavaScriptCore. V8 and Wago retain their existing
defaults. In the same batch, the automatic suffix candidate reached
960 MiB/s on V8 and 302 MiB/s on Wago at 2,047 bytes compared with
their controls at 1,061 and 851 MiB/s. The M4 ran on AC with background
VM activity and a concurrent Go compilation at the start. The
JavaScriptCore gains at 1,792 and 2,047 bytes agreed within half a
percentage point in the two process orders.
[Per-size rates and both sample orders](pair-tail-results/arm64).

Set `AS_SIMD_BLAKE_PAIR_TAIL=0` for the previous profile, or choose
`prefix` or `suffix` explicitly. The build checks every partial length
against an independent BLAKE3 reference and tests overlap, memory-end
spans and source matching. The default ARM64 JavaScriptCore build
matches the measured suffix module byte for byte.

In the commands above, pass `tail` as the final argument to
`build-paired.py`, set `out=build/blake-pair-tail/results/$arch`, pass
`pair-tail` to `measure-tree.sh`, and use
`build/blake-pair-tail/$arch-$engine` and `batch-pair-tail` with the
reporter. Use `corpora/blake3/columns/pair-tail-results/arm64` for
archive replay.

## One or two chunks after complete four-chunk subtrees

The transform can finish a digest directly after hashing complete
four-chunk subtrees. It merges their parent chaining values on the
existing tree stack, then computes the right subtree from the final
one or two chunks. The scalar schedule processes their blocks with the
GP compressor and pads only the final incomplete block. The mixed
schedule interleaves a full fifth chunk with the four SIMD chunks in
the last group. Both apply the root flag at the final parent, after all
input reads. The guard retains the stock path for trapping spans and
overlap with the hasher's scratch buffers.

The handwritten comparison shares the four-chunk prefix but hands the
suffix to the stock update and root finalizer. Validation checks every
length from 4,097 through 6,144, additional tree boundaries, and 158
lengths against `@noble/hashes`. The boundary check covers overlapping
input and output and writes before an out-of-bounds trap.

ARM64 Wago selects the scalar schedule at `-O3` for inputs from 5,121
through 6,144 bytes. These are complete-hash MiB/s on M4 Max across both
module orders.

| Input bytes | Plain SIMD | Previous as-simd | Handwritten | New as-simd |
| ---: | ---: | ---: | ---: | ---: |
| 5,121 | 608 | 607 | 1,266 | 1,271 |
| 5,632 | 644 | 641 | 1,277 | 1,275 |
| 6,144 | 668 | 667 | 1,268 | 1,250 |

The new Wago schedule was 1.87–2.09× plain SIMD at these sizes and
within 1.5% of the handwritten schedule. On V8, the complete-fifth-chunk
mixed schedule reached 1,918 MiB/s at exactly 5 KiB against 1,584 for
the previous transform. The V8 build also slowed adjacent sizes where
the new branch was bypassed, so the mixed schedule stays opt-in.
JavaScriptCore's prior profile beat the broader remainder experiments.
[Raw samples and verified rates](remainder-arm64.tar.gz).

```sh
npm run build:transform
rev=227dfd64ddb3760ae8547eb69a27da38c6cd8676
out=build/blake-remainder-default
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/blake3/wago.go "$rev"
for engine in v8 wago; do
  python3 corpora/blake3/columns/build-transpose.py ../blake-as "$engine" remainder-default arm64
done
atock -t bench -d 'as-simd: BLAKE3 suffixes' -e 6m -- sh -eu -c '
  out=$1
  for engine in v8 wago; do
    sh corpora/blake3/columns/measure-tree.sh arm64 "$engine" "$out/results" "$out/wago-build/wago" remainder-default
  done
' sh "$out"
for engine in v8 wago; do
  node corpora/blake3/report.mjs "$out/arm64-$engine" "$out/results/arm64-$engine" batch-remainder-default
done
```

The `remainder-default` sweep builds Wago's default and the explicit
V8 `full-mixed` candidate. Use mode `remainder` and suite
`batch-remainder` for the ungated experiments, including
JavaScriptCore. Set `AS_SIMD_BLAKE_REMAINDER=0` to restore the previous
Wago profile.
