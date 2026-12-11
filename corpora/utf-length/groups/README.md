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
original wide loop reaches a pair it cannot handle. Both apply at `-O3`
and use the original UTF-16 code for short input, malformed text, and
memory-edge cases.

The compiler applies this specialization to the normalized source of
the pinned utf-as module. The build confirms that the automatic and
handwritten versions have the same function bodies when both go through
the transform. It also confirms that the opposite conversion keeps the
same body and that a changed source bypasses the specialization.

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

AMD64 JavaScriptCore and Wago keep their prior defaults. The forced
resume schedule reached 0.87× and 0.84× their respective controls on
Canada. AMD64 V8 stayed within 1.5% of its previous rates on the synthetic
ASCII, BMP, and supplementary inputs. The SIMD-free column uses the
upstream scalar SWAR implementation with the transform.
[M4 automatic samples](auto-results/arm64), [Ryzen automatic samples](auto-results/x64).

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
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-16 sizing' -- \
  sh corpora/utf-length/groups/measure.sh "$arch" "$out/input" "$out/results" "$WAGO_STREAM_RUNNER"
node corpora/utf-length/groups/report.mjs "$arch" "$out/input" "$out/results"
```

Use `arch=x64` for Hub. Set `UTF_LENGTH_SWEEP` to `group` or `seams`
and choose a fresh output directory to rerun either handwritten sweep.
The reporter checks the input and Wasm hashes and matches the nine
samples in both module orders. Throughput counts UTF-16 input bytes.

Run the build with `preset` in place of `auto` to check that the
defaults emit the qualified Wasm and verify the public
`UTF8.byteLengthUnsafe` API on strings with valid pairs, lone surrogates,
and an optional null terminator. Set `AS_SIMD_UTF16_LENGTH=0` to isolate
the prior profile, `ascii` to force the leading-ASCII schedule, or
`resume` to force the AMD64 experiment.
