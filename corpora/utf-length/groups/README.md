# UTF-16 sizing across surrogate boundaries

The corpus builds the complete `utf8_length_from_utf16` function from
utf-as at `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. The inputs include
ASCII, multilingual BMP text, supplementary characters, valid pairs
that cross vector boundaries, and the complete Canada and Twitter JSON
documents converted to UTF-16LE.

The [handwritten loops](hand.ts) load 32 code units and pack their high
bytes into two byte vectors. They reuse those bytes to classify UTF-8
widths and validate surrogate pairs. The seam schedules consume the
32nd unit's low-surrogate partner when it lives just beyond the loaded
vectors, then continue at the next unit. This avoids sending the rest
of a valid document through the scalar loop. They check that the entire
span fits before doing so.

The first sweep compared per-group reductions, batched SIMD, a mix of
SIMD and four GP words, and a batch that could cross boundaries inside
each 32-unit group. On the complete Twitter input these versions
reached 0.97–1.11× the M4 control. The leading-ASCII seam version raised
Twitter throughput from 5,233 to 63,841 MiB/s on M4 V8 and from
5,384 to 75,444 MiB/s on M4 JavaScriptCore.
[Original sweep](results), [Seam sweep](seam-results).

The ARM64 V8, JavaScriptCore, and Wago profiles run a leading ASCII scan
and continue in the seam-aware loop. AMD64 V8 starts that loop when the
original wide loop reaches a pair it cannot handle. AMD64 JavaScriptCore
uses the outlined resume schedule described below. The profiles apply at
`-O3` and use the original UTF-16 code for short input, malformed text,
and memory-edge cases.

The compiler matches the SIMD width counter and the scalar surrogate
validation loop by structure. Function and local names can vary, and
the vector constants can be inline or declared in the module. The
[standalone corpus](structural.ts) checks all enabled profiles with
independent names and inline masks. It also checks that different width
rules, different validation rules, shadowed intrinsics, and shared memory
keep their original code. The upstream build checks that automatic and
handwritten versions emit the same function bodies under the transform
and that UTF-8-to-UTF-16 sizing keeps its original function body.

## Complete Twitter JSON

These rates count MiB/s of UTF-16 input for a complete call to
`utf8_length_from_utf16` over 806,636 input bytes. V8 and JavaScriptCore
pair each build with its own copy of the previous transform. The
table shows the previous-transform rate from the automatic comparison.
The M4 sweep ran on AC power.

| Host | Runtime | Plain SIMD | SIMD-free SWAR | Previous transform | Automatic |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 5,409 | 3,443 | 5,247 | 66,421 |
| M4 Max | JavaScriptCore | 5,061 | 3,525 | 5,416 | 74,223 |
| M4 Max | Wago | 4,789 | 3,058 | 4,549 | 34,392 |
| Ryzen 7 7800X3D | V8 | 3,614 | 2,348 | 3,633 | 42,598 |
| Ryzen 7 7800X3D | JavaScriptCore, opt-in | 5,497 | 2,664 | 4,669 | 44,344 |
| Ryzen 7 7800X3D | Wago, opt-in | 4,273 | 2,804 | 4,190 | 33,384 |

The capture left the AMD64 JavaScriptCore and Wago defaults alone. The
forced resume schedule reached 0.87× and 0.84× their respective controls
on Canada. AMD64 V8 stayed within 1.5% of its previous rates on the synthetic
ASCII, BMP, and supplementary inputs. The SIMD-free column uses the
upstream scalar SWAR implementation with the transform.
[M4 automatic samples](auto-results/arm64), [Ryzen automatic samples](auto-results/x64).

## Outlined UTF-16 sizing on Ryzen

`AS_SIMD_UTF16_LENGTH=outlined` keeps the original wide loop and calls
the seam-aware routine only when the loop stops with at least 256 units
remaining. The helper checks the complete input span before reading
ahead. `outlined-ascii` uses a separate sizing routine from the start
of long inputs. Both retain a Wasm call to the helper, while `resume`
inlines the seam loop into the original routine.

The sweep uses the complete Canada and Twitter JSON documents and the
four synthetic fixtures. Canada is entirely ASCII. Twitter has a
surrogate pair crossing an original eight-lane boundary. Every variant
is checked against an independent byte-length oracle, with separate
checks for malformed text and memory-edge traps. The build also checks
that the opposite conversion emits the same function body.

On the Ryzen 9 5950X, JavaScriptCore's outlined resume schedule measured
as follows. Each cell shows the result at 64-byte alignment and after
shifting the input by one byte. Throughput counts MiB/s of UTF-16 input.

| Input | Stock SIMD MiB/s | Outlined MiB/s | Outlined vs. matched control |
| --- | ---: | ---: | ---: |
| Canada | 63,894 / 62,485 | 62,437 / 60,201 | 1.020× / 0.987× |
| Twitter | 5,215 / 5,635 | 35,019 / 38,156 | 11.315× / 11.934× |
| Crossing pairs | 2,845 / 2,809 | 5,741 / 5,710 | 1.863× / 1.570× |

Stock SIMD and outlined use separate pairs against the matched as-simd
control. The existing inlined resume schedule ran at 0.941× and 0.916×
its JavaScriptCore controls on Canada. The outlined schedule reached
0.987–1.153× control across ASCII, BMP, and supplementary inputs.
On shifted Canada, the two module orders measured 1.008× and 0.966×
using the median time for each module.
AMD64 JavaScriptCore now selects it by default. V8 keeps the inlined
resume schedule, which held higher BMP and supplementary throughput.
Wago's outlined entry schedule reached 21,465–23,008 MiB/s on Twitter,
but measured 0.846× control on shifted Canada, so it stays opt-in.
[Raw samples and hashes](outlined-results/x64).

```sh
arch=x64
out=build/utf-length-groups
runner="$out/runner"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- sh -ec '
  npm run build:transform
  node corpora/utf-length/groups/build.mjs "$1" outlined
  node corpora/utf-length/groups/fixtures.mjs "$2/input"
  node corpora/utf-length/groups/check.mjs "$2/plain.wasm" "$2/$1"/*/*.wasm
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$3" corpora/stream-order/wago.go "$4"
' sh "$arch" "$out" "$runner" "$revision"
atock -t bench -d 'as-simd: outlined UTF-16 sizing' -e 2m -- \
  env UTF_LENGTH_SWEEP=outlined sh corpora/utf-length/groups/measure.sh \
  "$arch" "$out/input" "$out/outlined-results" "$runner/wago"
for phase in 0 1; do
  UTF_LENGTH_SWEEP=outlined AS_SIMD_BUFFER_PHASE="$phase" \
    node corpora/utf-length/groups/report.mjs "$arch" "$out/input" "$out/outlined-results/phase-$phase"
done
atock -t test -- node corpora/utf-length/groups/build.mjs "$arch" outlined-preset
```

## Reproduce

Use the [pinned compiler and JSON fixtures](../../README.md#build-the-24-standalone-programs)
and build the [Wago stream runner](../../stream-order#reproduce) at
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
out=build/utf-length-groups
node corpora/utf-length/groups/build.mjs "$arch" auto
node corpora/utf-length/groups/fixtures.mjs
node corpora/utf-length/groups/check.mjs "$out/plain.wasm" "$out"/hand*.wasm "$out/$arch"/*/auto.wasm "$out/$arch"/*/swar.wasm
export UTF_LENGTH_SWEEP=auto
atock -t bench -d 'as-simd: UTF-16 sizing' -- \
  sh corpora/utf-length/groups/measure.sh "$arch" "$out/input" "$out/results" "$WAGO_STREAM_RUNNER"
node corpora/utf-length/groups/report.mjs "$arch" "$out/input" "$out/results"
```

Use `arch=x64` for Ryzen. Set `UTF_LENGTH_SWEEP` to `group` or `seams`
and choose a fresh output directory to rerun either handwritten sweep.
The reporter checks the input and Wasm hashes and matches the nine
samples in both module orders. Throughput counts UTF-16 input bytes.

Run the build with `preset` in place of `auto` to check that the
defaults emit the qualified Wasm and verify the public
`UTF8.byteLengthUnsafe` API on strings with valid pairs, lone surrogates,
and an optional null terminator. Set `AS_SIMD_UTF16_LENGTH=0` to isolate
the prior profile, `ascii` to force the leading-ASCII schedule, or
`resume` to force the AMD64 experiment.

## Structural default qualification

The captured builds compare the structural pass at `358206b7` with the
source-pinned default at `eaec4330` and stock SIMD. They use AssemblyScript
0.28.21, utf-as `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`, and the
Canada and Twitter fixtures from json-as
`4bbe5d86a339419289c652954e5c192b98e537f6`. Both captures use aligned
input and both module orders. The ratios below compare throughput against
the stock SIMD build. Throughput counts MiB/s of UTF-16 input.

| Host | Runtime | Twitter MiB/s | Twitter vs. stock | BMP vs. stock |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 67,574 | 12.75× | 3.12× |
| M4 Max | JavaScriptCore | 76,025 | 15.19× | 4.02× |
| M4 Max | Wago | 41,641 | 8.47× | 2.36× |
| Ryzen 5950X | V8 | 34,190 | 8.90× | 2.01× |
| Ryzen 5950X | JavaScriptCore | 34,029 | 8.77× | 1.44× |
| Ryzen 5950X | Wago | 2,220 | 0.98× | 1.51× |

Across the four M4 inputs, the structural default measured 0.988–1.021×
the previous default. AMD64 Wago keeps its existing sizing profile.
[ARM64 samples and summary](structural-results/arm64) ·
[AMD64 samples and summary](structural-results/x64).

The first Ryzen sweep had short, variable samples for JavaScriptCore on
Twitter and V8 on Canada. With 128 MiB of work per sample, the current
default was 1.008× and 1.012× as fast as the previous default,
respectively. The Ryzen archive includes those longer samples.

```sh
arch=arm64
out=build/utf-length-groups
atock -t build -- sh -ec '
  npm run build:transform
  node corpora/utf-length/groups/build.mjs "$1" defaults
  node corpora/utf-length/groups/fixtures.mjs "$2/input"
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner"
' sh "$arch" "$out"
atock -t bench -d 'as-simd: UTF-16 sizing defaults' -- env UTF_LENGTH_SWEEP=defaults \
  sh corpora/utf-length/groups/measure.sh "$arch" "$out/input" "$out/refresh/$arch" \
  "$out/runner/wago" bmp crossing canada twitter
UTF_LENGTH_SWEEP=defaults node corpora/utf-length/groups/report.mjs \
  "$arch" "$out/input" "$out/refresh/$arch"
```

For Ryzen, use `arch=x64` and stage the Wasm, fixtures, shell and JS
runners, and AMD64 Wago runner under the same relative paths. Run the
measurement through `atock --on remote -t bench`. The Ryzen capture
pinned the measurement to CPU 2 and used the baseline x64 Bun build.
For longer JavaScriptCore or V8 samples, run the stock pair runner
with `UTF_LENGTH_SAMPLE_BYTES=134217728 AS_SIMD_BUFFER_PHASE=0`,
using `previous.wasm` and `default.wasm` in both orders.
