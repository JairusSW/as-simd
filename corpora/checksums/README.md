# Reflected CRC-16

The optimizer recognizes byte-at-a-time table recurrences that shift
the accumulator right and XOR the next byte into its low bits. It
checks the live table against the reflected polynomial `0xa001`. On
a valid span of at least 512 bytes, with a seed that fits in 16 bits,
it reverses the input bits within each byte and uses the same
polynomial fold as the forward CRC. The native build reverses nibbles
with SIMD shuffles. The SIMD-free build reverses packed bytes in
integer registers. The original loop covers shorter inputs, unusual
seeds, edited tables, shared memory, and potentially trapping reads.

[Buildable recurrence](reflected.ts) · [Handwritten slicing-by-four comparison](slice.ts).

## Ryzen 5950X

Rates are MiB/s of input. The fixtures use bytes from the FLAC corpus's
WAV recording, repeated for the longest input. The plain build uses
the stock AssemblyScript loop in a SIMD-enabled module. The handwritten
build uses four precomputed tables.

| Engine | Input | Plain | Automatic SIMD | Automatic SWAR | Handwritten |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,500 B | 531 | 4,899 | 2,097 | 1,268 |
| JavaScriptCore | 1,500 B | 533 | 4,218 | 2,029 | 1,341 |
| Wago | 1,500 B | 514 | 2,157 | 1,196 | 970 |
| V8 | 64 KiB | 532 | 7,020 | 2,320 | 1,279 |
| JavaScriptCore | 64 KiB | 534 | 5,408 | 2,297 | 1,357 |
| Wago | 64 KiB | 568 | 6,738 | 2,020 | 1,199 |

The automatic SIMD build reached 10.1–13.2× the plain loop and
4.0–5.6× slicing-by-four at 64 KiB. At 64 bytes it took the original
table loop, and slicing-by-four was faster on all three engines.
The run pinned CPU 2 and used AssemblyScript 0.28.21 and Wago
`227dfd64`. Sample rows include the JavaScript runtime versions.
[Raw samples](results/ryzen-samples.tar.gz) · [All rates](results/ryzen-summary.jsonl).

## Reproduce

```sh
arch=x64
root=build/crc16-reflected
atock -t build -- sh -ec '
  npm run build:transform
  sh corpora/checksums/build.sh "$1"
  node corpora/checksums/fixtures.mjs
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh \
    "$2/wago-$1" corpora/utf-length/swar-runs/wago.go
' sh "$arch" "$root"
atock -t test -- sh -ec '
  for engine in v8 jsc wago; do
    for mode in native portable; do
      node corpora/flac/check-rule.mjs "$mode" "$1/$2/$engine" reflected
    done
    wasm-tools validate --features all,-simd,-relaxed-simd "$1/$2/$engine/recurrence-portable.wasm"
  done
' sh "$root" "$arch"
atock -t bench -d 'as-simd: reflected CRC-16' -- \
  sh corpora/checksums/measure.sh "$arch" "$root/wago-$arch/wago"
SWAR_RUNS_MODULES_DIR="$root/$arch" node corpora/utf-length/swar-runs/report.mjs \
  "$arch" "$root/input" "$root/$arch/results" \
  recurrence-plain recurrence-native recurrence-portable recurrence-slice
```

Use `arch=arm64` for the ARM64 profile. To build the Wago runner on
macOS for the Ryzen host, set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0`
for the Wago build. Stage the inputs, Wasm modules, scripts, and runner
at the same relative paths on `remote` and use `atock --on remote`
for measurement. For replay, extract the sample archive and pass its
directory as the third argument to the report command.
