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
Twitter throughput from 5,232 to 63,841 MiB/s on M4 V8 and from
5,383 to 75,444 MiB/s on M4 JavaScriptCore.
[Original sweep](results), [Seam sweep](seam-results).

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
