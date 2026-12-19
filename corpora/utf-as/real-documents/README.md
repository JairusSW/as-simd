# Complete utf-as documents on ARM64 and AMD64

This corpus runs the installed utf-as UTF-8/UTF-16 transcoders on three
complete json-as JSON payloads and four complete utf-as HTML fixtures. It
compares stock SIMD with the as-simd default profile, including both
conversion directions. The decoder-only `pairwise-adaptive` experiment is
also recorded. Each paired run checks the output bytes before timing. The
same two modules run in both orders, with nine measured rounds per order.

The ARM64 capture used as-simd `5ad7571be3b14111c9c57a0accd6ea86021ffcba`,
utf-as `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`, json-as
`dfff94b4e070eab2800c1af783985c06845f7d2d`, AssemblyScript 0.28.21,
Node 26.4.0, and Bun 1.4.0 (`bb49700f`) on an Apple M4 Max. The receipts
include input and module SHA-256 hashes, host process snapshots, and all
paired timing samples.

| Runtime | UTF-8 to UTF-16 | UTF-16 to UTF-8 | Both directions |
| --- | ---: | ---: | ---: |
| V8 | 0.998× | 1.218× | 1.102× |
| JavaScriptCore | 1.089× | 1.215× | 1.150× |
| V8 on Ryzen 9 5950X | 1.063× | 1.268× | 1.161× |

Ratios are stock time divided by as-simd time. Each fixture has equal
weight in the geometric mean. V8's Twitter JSON decode measured 0.964×;
other V8 decodes were within about 1% of stock. JSC's decode gains varied
from 0.999× on CITM catalog to 1.281× on Russian HTML. The `pairwise-adaptive`
decoder variant measured **1.009×** against the current V8 default over the
seven documents, with Russian HTML at 0.978×. It remains opt-in.

The M4 host snapshots show concurrent virtualization and Wasmtime activity,
especially during the Node run. Its results support the selection decision
but are not an idle-host qualification. The Ryzen host had a load average
below one during the V8 run; all seven decodes and all seven encodes improved
there. This capture does not establish Wago or AMD64 JavaScriptCore behavior
for this revision.

The AMD64 run used the same source revisions and AssemblyScript 0.28.21,
with Node 26.4.0 on a Ryzen 9 5950X. The current transform was staged from
the `7c9578ce` checkout. Its stock module SHA-256 matched the ARM64 stock
module; the transformed modules differ by architecture. The
[`results/x64`](results/x64) receipts include the paired samples and hashes.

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
[`results/arm64`](results/arm64) and [`results/x64`](results/x64). To rerun the adaptive decoder comparison,
set `UTF_BENCH_DECODE_ONLY=1` and pass `default-v8.wasm` and
`pairwise-v8.wasm` to `corpora/utf-as/run.mjs`, then reverse the module order.
Use `UTF_BENCH_PAYLOADS` for JSON and `UTF_BENCH_WIKIPEDIA` for HTML, as in
`measure.sh`.

On an AMD64 host, pass an output directory and `x64` to `build.sh`, then
pass that output directory to `measure.sh`. The scripts use the same source
and fixture checks on either architecture. The measurement script skips a
runtime if it is unavailable on the host.

## Three-profile comparison at `b5a8197a`

The [new ARM64 receipts](results/arm64-b5a8197a) compare stock SIMD, the
portable as-simd profile, and an M4-targeted default compiled separately for
V8 and JavaScriptCore. They use the same seven complete documents, pinned
utf-as/json-as sources, AssemblyScript 0.28.21, and output-byte checks as the
earlier capture. These runs used Node 26.4.0 and Bun 1.4.0 on an M4 Max.
Each pair was measured in both module orders. Ratios are geometric means of
the seven paired fixture ratios, with equal weight per fixture.

| Runtime | Comparison | UTF-8 to UTF-16 | UTF-16 to UTF-8 |
| --- | --- | ---: | ---: |
| V8 | portable / stock | 1.000× | 1.155× |
| V8 | tuned / portable | 0.998× | 1.056× |
| V8 | tuned / stock | 1.007× | 1.221× |
| JavaScriptCore | portable / stock | 1.008× | 1.077× |
| JavaScriptCore | tuned / portable | 1.063× | 1.103× |
| JavaScriptCore | tuned / stock | 1.077× | 1.241× |

The ratios are time in the first profile divided by time in the second.
The portable profile already captures much of the V8 encoder gain. The
remaining JSC gain is larger in both directions. The pairwise ratios are
from separate runs, so their products need not equal the direct stock/default
ratios. Host snapshots recorded concurrent virtualization and other CPU
activity, so these small differences need confirmation on a quieter host.

An extra candidate enabled the generic `AS_SIMD_UTF16_LENGTH=ascii` pass in
the portable profile. Against portable, the seven-document geometric means
were 0.999× decode and 0.998× encode on V8, and 1.008× decode and 1.005×
encode on JSC. The largest individual change was Russian HTML decode on JSC
at 1.079×; the aggregate did not justify a portable default change. Its
paired receipts are `*-length-{forward,reverse}.jsonl` in the same directory.

`build.sh` now also builds `portable.wasm`, and `measure.sh` records all three
pairs in both orders. Reproduce with the commands above, then summarize with:

```sh
python3 corpora/utf-as/real-documents/report.py build/utf-real/results
```
