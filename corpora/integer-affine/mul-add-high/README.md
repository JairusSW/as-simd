# High-word multiply-add

The matcher proves that a helper computes the high 64 bits of
`a * b + carry` from unsigned 32-bit limbs. It follows direct imports
and accepts renamed operands and locals. With a constant multiplier
that fits in 32 bits, the replacement uses two products and one carry
between limbs. Both limb sums fit in `u64`. The x64 V8, JavaScriptCore,
and Wago speed profiles select the measured multiply-by-ten case.
Set `AS_SIMD_XJB_DECIMAL_CARRY=1` to exercise all unsigned 32-bit
constant multipliers or `0` for the control.

[Independent integer fixture](stream.ts) · [xjb-as formatter fixture](suite.ts).

## Ryzen 5950X

The rates count input bytes in MiB/s. Canada and Lottie use the
fractional numbers from pinned json-as fixtures. The benchmark runs
xjb-as formatting directly on those values.

| Runtime | 64 KiB of carry pairs | Canada formatting | Lottie formatting |
| --- | ---: | ---: | ---: |
| V8 | 11,060 → 14,347 | 262.2 → 261.8 | 287.9 → 290.5 |
| JavaScriptCore | 12,523 → 14,369 | 270.5 → 276.2 | 294.5 → 296.6 |
| Wago | 10,276 → 11,984 | 111.0 → 112.9 | 130.6 → 132.4 |

The carry loop gained 14.7–29.7%. Formatter throughput ranged from
0.2% slower to 2.1% faster. The run used AssemblyScript 0.28.21,
xjb-as 1.0.0, Wago `227dfd64`, and CPU 2 on Ryzen. The x64 automatic
build emits the same Wasm as the timed candidate on all three engines.
[Raw samples](results/ryzen-samples.tar.gz) · [All rates](results/ryzen-summary.jsonl).

## Reproduce

Install the repository dependencies and use the xjb-as 1.0.0
dependency from the sibling json-as checkout.

```sh
arch=x64
root=build/mul-add-high
fixture=corpora/integer-affine/mul-add-high
test -e node_modules/xjb-as || ln -s "$PWD/../json-as/node_modules/xjb-as" node_modules/xjb-as
mkdir -p "$root/payloads"
git -C ../json-as archive 05a114f0f7223ee59513ea6c56a856933496fa58 \
  assembly/__benches__/payloads/canada.min.json assembly/__benches__/payloads/lottie.min.json |
  tar -xf - --strip-components=3 -C "$root/payloads"
atock -t build -- sh -ec '
  npm run build:transform
  node "$1/fixtures.mjs" "$2/payloads"
  sh "$1/bench.sh" "$3" build
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh \
    "$2/wago-$3" corpora/utf-length/swar-runs/wago.go
' sh "$fixture" "$root" "$arch"
atock -t test -- sh -ec '
  for mode in 0 1; do
    AS_SIMD_XJB_DECIMAL_CARRY=$mode node_modules/.bin/asc "$1/stream.ts" \
      --config none --disable simd -O3 --transform ./transform --exportRuntime -o "$2/test-$mode.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$2/test-$mode.wasm"
  done
  node "$1/check.mjs" "$2/test-0.wasm" "$2/test-1.wasm"
  sh corpora/json-as/float-digits/build-carry.sh
' sh "$fixture" "$root"
atock -t bench -d 'as-simd: high-word multiply-add' -- \
  sh "$fixture/bench.sh" "$arch" measure "$root/wago-$arch/wago"
SWAR_RUNS_MODULES_DIR="$root/$arch" node corpora/utf-length/swar-runs/report.mjs \
  "$arch" "$root/input" "$root/$arch/results" control candidate
```

Set `arch=arm64` for ARM64 builds. For Ryzen, build the Wago runner
for Linux AMD64 and stage the benchmark files at the same relative
paths on `remote`. Run the measurement through `atock --on remote`.
To replay the results, extract the archive and pass its directory to
the report command in place of `"$root/$arch/results"`.
