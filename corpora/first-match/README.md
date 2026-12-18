# Packed interval scans

[The AssemblyScript fixture](intervals.ts) looks for the first lane
outside an inclusive interval. It includes byte, halfword, and word
scans with different cursor names and interval constants. A fourth
loop covers an interval whose packed subtraction can wrap.

The ARM64 V8 profile uses the existing packed load to prove that a
following 16-byte SIMD load stays on a mapped page. It checks the
next vector once and resumes the original packed loop. A short tail,
an unreadable next page, or an unproven interval keeps the existing
scan. The native and shared-memory checks compare results and traps
at every lane position and at page seams.

On M4 Max V8, the three scans ran 1.23–1.31× as fast on complete
4 KiB runs and 1.21–1.27× as fast when the first failing lane was
halfway through. The 32-byte cases ranged from 0.95× to 1.06×.
Rates combine both module orders.
[Wasm and paired samples](intervals-arm64.tar.gz).

```sh
atock -t test -- sh -ec '
  npm run build:transform
  node transform/__tests__/first-match.test.mjs
'
root=build/first-match-tests
atock -t build -- env AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 AS_SIMD_JSON_DIGITS=0 \
  node_modules/.bin/asc corpora/first-match/intervals.ts --config none --enable simd -O3 \
    --transform ./transform -o "$root/interval-control.wasm"
atock -t bench -d 'as-simd: packed interval scans' -- sh -ec '
  node corpora/first-match/run.mjs "$1/interval-control.wasm" "$1/interval-auto.wasm" --intervals
  node corpora/first-match/run.mjs "$1/interval-auto.wasm" "$1/interval-control.wasm" --intervals
' sh "$root"
```

To replay the archive, extract it to a directory and pass the
directory to `node corpora/first-match/report-intervals.mjs`.

## Guarded SIMD-free copies

The [AssemblyScript copy fixture](copy-runs.ts) works a tile at a time.
It stops before writing a tile that contains a control, a marker, or a
masked tag. The optimizer recognizes the signed narrowing, byte
predicates, and ordered pair of loads and stores. It lowers the
classifier and the copies to 64-bit words. The ordinary SIMD-free speed
profile enables this on ARM64 and when no target is specified. The x64
comparison selects it with `AS_SIMD_JSON_STRING_WORDS=escape-tiered`.

The two loads still complete before the first store. Each split store
checks the upper half first, so an out-of-bounds vector leaves no bytes
from that vector written. The differential tests cover all UTF-16
values, aliasing buffers, shared memory, and partial writes before a trap.
The fixture covers classifiers with different numbers of markers and
rejects reads that use an unproven forward declaration.

The pinned json-as range serializer and three Classic model builds
also match the previous transform at an identical compiler import
path. Managed strings are checked against stock SIMD. The raw
allocation and trapping cases are compared against the matching prior
portable profile.
[Serializer hashes and reproduction](../json-as/packed-strings/README.md#structural-copy-qualification).
