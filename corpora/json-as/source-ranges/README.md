# Retained JSON source ranges

The retained `JSON.Obj` serializer scans its original source to find
numbers it needs to reformat, then copies the spans in between. The
typed Classic OTFCC model instead stores its sections as `JSON.Raw`
and copies them verbatim. Classic's separate untouched `JSON.Obj`
forwarding benchmark exercises the retained-source scanner.

With `AS_SIMD_JSON_RAW_RANGES=1`, the [corpus transform](transform.mjs)
checks 16 UTF-16 units at a time for quotes, minus signs, decimal points,
and exponent markers. It advances
through the last separator ahead of the first marker. Trailing digits
stay with the original reader, including when the next window starts
with a decimal point or exponent. `AS_SIMD_JSON_RAW_RANGES=fast` adds an
exit for clean windows with a non-digit final lane. `signed` also checks
the following lane before including a minus in the plain integer run.
Negative zero remains on the original path. The ordinary loop handles
potential rewrites, malformed tokens, incomplete groups, and spans that
could trap.

The transform recognizes the pinned Classic writer and the later
malformed-token-aware writer at `4bbe5d86` by checksum. For the latter it
only skips digits and a subset of known token delimiters, so malformed
tokens stay with the original reader.

```sh
npm run build:transform
sh corpora/json-as/source-ranges/build.sh
```

The test compares exact output from the original and vectorized writers
across decimal boundaries, long integers, escaped strings, malformed
tokens, misaligned inputs, and spans at the end of linear memory. Set
`JSON_RAW_STAGE` to reuse an existing build directory containing the
pinned json-as source. The script can stage that source from a sibling
json-as checkout with dependencies installed.

To build against the later writer, use a fresh staging directory and
`JSON_PACKED_REVISION=4bbe5d86a339419289c652954e5c192b98e537f6`.

## Full-model coverage

The direct typed Classic OTFCC and Lottie capture compared all three scan
schedules on V8, JavaScriptCore, and Wago. Every candidate Wasm was
byte-identical to its matched as-simd control. The differences in
measured throughput therefore do not measure this optimization. The
reporter checks those identities against the builds.
[Coverage receipts and summary](results/arm64-typed-coverage.tar.gz).

The [`JSON.Obj` fixture](forward.ts) calls public `JSON.parse` and
`JSON.stringify` and checks that the parsed object retained source. Each
candidate changed the compiled Wasm and produced the same serialized
bytes as upstream on the complete 63 MiB minified OTFCC document.

All three variants slowed the complete serializer on M4 Max. Rates are
MiB/s of UTF-8 input. Each candidate ratio is against its matched as-simd
control. The last column compares the signed variant with upstream in a
direct pair or, on Wago, the same rotated run.

| Runtime | SIMD scan | Fast exit | Signed scan | Signed scan vs. upstream |
| --- | ---: | ---: | ---: | ---: |
| V8 | 408 (0.56×) | 413 (0.56×) | 393 (0.55×) | 0.54× |
| JavaScriptCore | 422 (0.49×) | 419 (0.50×) | 398 (0.47×) | 0.47× |
| Wago | 398 (0.64×) | 396 (0.63×) | 376 (0.60×) | 0.59× |

Both process orders showed the slowdown. The host was on AC power with
background VM and desktop activity. The scan schedules now live in the
corpus transform. [Raw samples and verified summary](results/arm64-obj-forwarding.tar.gz).

```sh
npm run build:transform
export JSON_PACKED_ROOT=build/json-obj-source-ranges JSON_PACKED_MODELS=otfcc
export JSON_PACKED_OBJECT=1 JSON_PACKED_CLASSIC=1 JSON_PACKED_SERIALIZE_ONLY=1
export JSON_PACKED_PROFILES='scan fast signed signed-plain' JSON_WAGO_PROFILES='plain control scan fast signed'
export JSON_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
root=$JSON_PACKED_ROOT
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/json-as/window-scan/wago.go "$JSON_WAGO_REVISION"
python3 ~/benchmark-lock.py --wait --planned-minutes 10 --owner 'as-simd: Classic JSON.Obj forwarding' -- \
  sh -ec '
    node corpora/json-as/packed-strings/build.mjs arm64 --source-ranges
    sh corpora/json-as/packed-strings/measure.sh arm64 "$JSON_PACKED_ROOT/results" "$1"
  ' sh "$root/runner/wago"
node corpora/json-as/packed-strings/report.mjs arm64 "$root/results"
```
