# Current json-as Classic comparison

This capture compares json-as main `dfff94b4e070eab2800c1af783985c06845f7d2d`
with and without as-simd `b63c9ec1f0984d5a4d7c9d4d206fc2857b4397c9`.
It covers all 16 Classic layouts from nine corpora, with typed parsing,
owned serialization, and validation. Both modules use json-as's transform,
AssemblyScript 0.28.21 at `-O3`, and wasm-opt 130 with the Classic flags.
The candidate also uses as-simd's ARM64 engine profile. The harness checks
the parsed model against the upstream Python oracle and serialized bytes
before timing each module in both orders.

| Comparison | Runtime | Parse | Serialize | Validate |
| --- | --- | ---: | ---: | ---: |
| as-simd / json-as main | V8 | 0.985× | 1.005× | 1.016× |
| as-simd / json-as main | JavaScriptCore | 0.974× | 0.995× | 0.977× |
| digit probe off / as-simd default | V8 | 1.001× | 1.001× | 1.016× |

These are equal-weight geometric means over the 16 layouts. Each layout
ratio uses all nine paired samples in each module order. The second V8
comparison changes only `AS_SIMD_JSON_DIGITS=0`. It leaves as-simd's other
passes enabled. Minified Poet validation gained 16.6% against the default,
and minified CITM Catalog gained 13.4%; Canada validation lost 1–1.4%.
The full-corpus validation gain was 1.6%, while parse and serialization
were flat. The digit-probe default remains unchanged pending a general
runtime profitability rule that protects short numeric runs.

The M4 Max ran on AC, but host snapshots show virtualization and Docker
activity and a load average between four and ten during the full-model
capture. Several isolated parse and serialization results changed with
module order; they should not drive a default change. The Poet and CITM
validation gains appeared in both orders. This capture does not qualify
current main on AMD64 or Wago.

The [archive](results/current-main-arm64.tar.gz) contains the JSON Lines
receipts, host snapshots, and both summary methods. Its SHA-256 is
`bd41c289620986caf8d3b9cf7d625dbc0912710f9fb266524bbe57d768e9da71`.
The [paired reporter](report-current.mjs) checks each input and Wasm hash
against rebuilt modules before recomputing the ratios above.

## Reproduce

Start with a sibling `../json-as` checkout containing the pinned revision.
From the as-simd repository root:

```sh
export AS_SIMD_CLASSIC_REVISION=dfff94b4e070eab2800c1af783985c06845f7d2d
export AS_SIMD_CLASSIC_DIR=build/json-classic-current
atock -t build -d 'as-simd: build transform' -- npm run build:transform
atock -t build -d 'as-simd: current Classic models' -- \
  sh corpora/json-as/classic.sh build
AS_SIMD_CLASSIC_ENGINES='v8 jsc' atock -t bench \
  -d 'as-simd: current Classic models' -e 15m -- \
  sh corpora/json-as/classic.sh measure build/json-classic-current/results
atock -t build -d 'as-simd: Classic digit control' -- \
  sh corpora/json-as/classic/digit-optout.sh build
atock -t bench -d 'as-simd: Classic digit control' -e 10m -- \
  sh corpora/json-as/classic/digit-optout.sh measure
node corpora/json-as/classic/report-current.mjs
```

Set `AS_SIMD_CLASSIC_JOBS` to limit concurrent model builds. To validate
the archived receipts after rebuilding, extract the archive inside
`build/json-classic-current` and run the same paired reporter.
