# Complete utf-as documents on ARM64

This corpus runs the installed utf-as UTF-8/UTF-16 transcoders on three
complete json-as JSON payloads and four complete utf-as HTML fixtures. It
compares stock SIMD with the as-simd default profile, including both
conversion directions. The decoder-only `pairwise-adaptive` experiment is
also recorded. Each paired run checks the output bytes before timing. The
same two modules run in both orders, with nine measured rounds per order.

The capture used as-simd `5ad7571be3b14111c9c57a0accd6ea86021ffcba`,
utf-as `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`, json-as
`dfff94b4e070eab2800c1af783985c06845f7d2d`, AssemblyScript 0.28.21,
Node 26.4.0, and Bun 1.4.0 (`bb49700f`) on an Apple M4 Max. The receipts
include input and module SHA-256 hashes, host process snapshots, and all
paired timing samples.

| Runtime | UTF-8 to UTF-16 | UTF-16 to UTF-8 | Both directions |
| --- | ---: | ---: | ---: |
| V8 | 0.998× | 1.218× | 1.102× |
| JavaScriptCore | 1.089× | 1.215× | 1.150× |

Ratios are stock time divided by as-simd time. Each fixture has equal
weight in the geometric mean. V8's Twitter JSON decode measured 0.964×;
other V8 decodes were within about 1% of stock. JSC's decode gains varied
from 0.999× on CITM catalog to 1.281× on Russian HTML. The `pairwise-adaptive`
decoder variant measured **1.009×** against the current V8 default over the
seven documents, with Russian HTML at 0.978×. It remains opt-in.

The host snapshots show concurrent virtualization and Wasmtime activity,
especially during the Node run. These results support the selection decision
but are not an idle-host qualification. They do not establish AMD64 or Wago
behavior for this particular revision.

## Reproduce

From the repository root, install dependencies and build the transform, then:

```sh
atock -t build -d 'as-simd: complete utf-as modules' -- \
  sh corpora/utf-as/real-documents/build.sh
atock -t bench -d 'as-simd: complete utf-as documents' -e 5m -- \
  sh corpora/utf-as/real-documents/measure.sh
```

The build recipe expects sibling `../utf-as` and `../json-as` checkouts at
the pinned revisions. `measure.sh` writes JSON Lines receipts to
`build/utf-real/results`; the captured receipts are in
[`results/arm64`](results/arm64). To rerun the adaptive decoder comparison,
set `UTF_BENCH_DECODE_ONLY=1` and pass `default-v8.wasm` and
`pairwise-v8.wasm` to `corpora/utf-as/run.mjs`, then reverse the module order.
Use `UTF_BENCH_PAYLOADS` for JSON and `UTF_BENCH_WIKIPEDIA` for HTML, as in
`measure.sh`.
