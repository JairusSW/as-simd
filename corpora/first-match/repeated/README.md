# Repeated-value scan exits

The optimizer recognizes vector, packed integer, and scalar scans
that consume consecutive lanes equal to a constant. On a mismatch
it reuses the loaded value to find the first different byte,
halfword, or word. It can do this when subsequent stages use the
same constant and their reads fit within the failed probe. The
original suffix handles short spans and wrapping pointer arithmetic.
The matcher works on the compiled Wasm, including literal splats and
vector equality or inequality tests.

`AS_SIMD_JSON_SPACE_EXIT=mask` uses a SIMD lane mask for the exit.
`AS_SIMD_JSON_SPACE_EXIT=word` finds the offset in integer registers.
[Independent AssemblyScript fixture](scan.ts) ·
[Pinned json-as validation](../../json-as/space-exit).

## Ryzen 5950X

Rates are MiB/s of accepted input bytes. The early-stop inputs have
a mismatch two bytes past the halfway point. Each timing order uses
the same unaligned tag buffer.

| Runtime | Input | Control | Mask | Word | Handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | 32 B clean | 2,625 | 2,308 | 2,320 | 2,850 |
| JavaScriptCore | 32 B clean | 2,462 | 2,303 | 2,391 | 2,735 |
| Wago | 32 B clean | 84 | 84 | 84 | 85 |
| V8 | 4 KiB clean | 27,174 | 26,669 | 26,980 | 21,901 |
| JavaScriptCore | 4 KiB clean | 30,052 | 29,800 | 29,948 | 22,247 |
| Wago | 4 KiB clean | 6,362 | 6,947 | 6,359 | 6,352 |

The mask schedule improved Wago by 9% on clean 4 KiB scans and
5% on the 4 KiB early-stop input in both orders. V8 lost 12% on
the 32-byte clean input, and JavaScriptCore lost 6%. The two
schedules remain opt-in. The capture used AssemblyScript 0.28.21
and Wago `227dfd64`, with execution pinned to CPU 2.
[Raw samples](results/ryzen-samples.tar.gz) · [All rates](results/ryzen-summary.jsonl).

## Reproduce

```sh
arch=x64
root=build/repeated-scans
source=corpora/first-match/repeated
atock -t build -- sh -ec '
  npm run build:transform
  sh "$1/bench.sh" "$2" build
  node "$1/fixtures.mjs"
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh \
    "$3/wago-$2" corpora/utf-length/swar-runs/wago.go
' sh "$source" "$arch" "$root"
dir="$root/$arch/v8"
atock -t test -- node "$source/check.mjs" "$dir/control.wasm" "$dir/mask.wasm" "$dir/word.wasm"
atock -t bench -d 'as-simd: repeated-value scans' -- \
  sh "$source/bench.sh" "$arch" measure "$root/wago-$arch/wago"
SWAR_RUNS_MODULES_DIR="$root/$arch" node corpora/utf-length/swar-runs/report.mjs \
  "$arch" "$root/input" "$root/$arch/results" control mask word hand
```

Pass `--wrap` to the check to exercise the 4 GiB wasm32 boundary.
For ARM64 builds use `arch=arm64`. For the Ryzen results, build the
Wago runner for Linux AMD64 and stage the files at the same paths on
`remote`. Run the measurement through `atock --on remote`.
To replay the archived results, extract the raw samples and pass the
extraction directory to the report command in place of the results directory.
