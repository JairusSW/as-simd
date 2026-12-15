# Retained JSON source ranges

The pinned Classic OTFCC model stores its sections as `JSON.Raw`. Its
serializer scans retained source to find numbers it needs to reformat,
then copies the spans in between. This is a different code path from
the writer for complete managed strings.

With `AS_SIMD_JSON_RAW_RANGES=1`, as-simd checks 16 UTF-16 units at a time
for quotes, minus signs, decimal points, and exponent markers. It advances
through the last separator ahead of the first marker. Trailing digits
stay with the original reader, including when the next window starts
with a decimal point or exponent. The ordinary loop handles all potential
rewrites, malformed tokens, incomplete groups, and spans that could trap.
The rule recognizes the pinned source writer and its digit scanner by
checksum. It remains opt-in pending full-model timing.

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
