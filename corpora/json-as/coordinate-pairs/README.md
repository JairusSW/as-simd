# Paired binary64 division in the complete Canada parser

The experiment replaces two scalar divisions in the pinned json-as 14-digit
coordinate-pair reader with one `f64x2.div`. It keeps the original GP
digit validation and wide conversion. The fast path admits two exact
binary64 mantissas below 2^53 in strict binary64 mode. It applies each sign
before conversion, which is exact for this range. Strict syntax in this
branch excludes a zero mantissa. The `lanes` variant extracts and stores
each result separately. The `store` variant uses a single 16-byte store
when the original two stores can both access linear memory.

The table shows paired throughput ratios for the full typed parser relative
to the existing as-simd build. Each entry is the geometric mean of throughput
ratios derived from two opposite-order process medians.

| Runtime | Canada minified, lanes / store | Canada pretty, lanes / store |
| --- | ---: | ---: |
| V8 | 1.171× / 1.025× | 0.982× / 0.979× |
| JavaScriptCore | 0.989× / 0.975× | 0.973× / 0.990× |
| Wago | 0.836× / 0.818× | 0.867× / 0.853× |

V8's minified separate-store result varied from 1.377× to 0.995× over
the two process orders, and the same candidate reached 1.001× against
stock json-as. The Wago losses repeated in both orders. The M4 Max ran
on AC with background VM activity. This stays a corpus-only transform.
All 111,126 materialized binary64 coordinates per layout matched the
host JSON parser in all 12 builds before timing. The complete outputs
also passed the upstream model oracle and exact serialization comparisons.

[Per-pair rates and process-order ratios](results/arm64-summary.jsonl) ·
[Raw timings and host snapshots](results/arm64.tar.gz)

## Reproduce

Use the pinned upstream checkout, AssemblyScript, and Binaryen described in
the [classic comparison](../classic). Stage the classic modules and schemas
first. For Wago, use the classic model runner built at revision
`40aa8e2f4d6be40040bc2dca142cf85482c389a0`.

```sh
npm run build:transform
fixture=corpora/json-as/coordinate-pairs
out=build/json-classic/coordinate-pairs/results
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
sh "$fixture/run.sh" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired Canada division' -- \
  sh "$fixture/run.sh" measure "$out" "$WAGO_RUNNER" "$revision"
node "$fixture/report.mjs" "$out" "$revision"
```

Alternatively, unpack the raw archive into the results directory and run
the reporter against rebuilt Wasm. The reporter checks input and module
hashes and the Wago revision for every retained pair.
