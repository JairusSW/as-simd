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

The matcher also accepts equivalent loop induction: `usize(8) <= count`,
swapped pointer and count updates, and assignments such as
`count = count - 8` and `cursor = cursor + 8`. The test generates these
variants from the fixture and verifies that their optimized halfword
scan has the same emitted function body as the canonical loop, as well
as the same results and traps as the untransformed program.

The same matcher recognizes the experimental schedules used by the
[json-as digit corpus](../json-as/digit-runs). The single-vector
schedules cover all three lane widths. The paired schedule only
narrows a halfword interval whose upper endpoint is
below 255, so unsigned saturation cannot turn an out-of-range value
into a match. The checks exercise each schedule on the independent
fixture and validate the scalar fallback for an interval ending at 255.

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

The x64 V8 and JavaScriptCore speed profiles also group bounded,
disjoint copies into windows of up to 64 KiB when WebAssembly
Bulk Memory is enabled. They scan each window with packed words and
copy its clean prefix with `memory.copy`. A guard checks both spans
against the current memory size and checks that neither cursor can wrap.
Short, overlapping, and potentially trapping spans use the interleaved
packed loop.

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

At 1 MiB on Ryzen 5950X, these are the rates in MiB/s. The ranges
cover the mixed BMP and ASCII fixtures.

| Runtime | Native SIMD | Direct polyfill | Packed words |
| --- | ---: | ---: | ---: |
| V8 | 8,695–14,368 | 19–36 | 3,395–5,601 |
| JavaScriptCore | 15,020–17,445 | 22–42 | 3,024–4,206 |
| Wago | 9,209–11,730 | 15–28 | 3,169–4,442 |

[Raw Ryzen samples and report](copy-run-results/x64).

The paired timings count input bytes copied. Each test uses a disjoint,
unaligned destination and processes either ASCII or mixed BMP text.
The native build uses stock SIMD, and the direct polyfill build disables
as-simd optimization. The Wago comparison uses
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
arch=arm64
dir=build/clean-copy-runs
atock -t build -- sh -ec '
  npm run build:transform
  node corpora/first-match/build-copy-runs.mjs "$1"
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh \
    "$2/wago-$1" corpora/utf-length/swar-runs/wago.go
' sh "$arch" "$dir"
atock -t bench -d 'as-simd: guarded copies' -- \
  sh corpora/first-match/measure-copy-runs.sh "$arch" "$dir/wago-$arch/wago"
node corpora/first-match/report-copy-runs.mjs "$arch" "$dir/$arch" \
  "$dir/input" "$dir/$arch/results"
```

For Ryzen, use `arch=x64` and build the Wago runner with
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0`. Stage the modules, fixtures,
runner, and benchmark scripts at their existing relative paths and
run the measurement through `atock --on remote -t bench`. The capture
used CPU 2 and the baseline x64 Bun build.

### Copy window sweep on Ryzen 5950X

The three schedules use SIMD-free Wasm compiled with Bulk Memory. The
two-pass full-span scan lost throughput on the 1 MiB ASCII input.
The 64 KiB windows improved all six V8 and JavaScriptCore cases.
Interleaving was fastest for all six Wago cases. These 1 MiB rates
are in MiB/s.

| Runtime | Input | Interleaved | Full span | 64 KiB windows |
| --- | --- | ---: | ---: | ---: |
| V8 | Mixed BMP | 4,239 | 3,948 | 4,546 |
| V8 | ASCII | 6,379 | 5,497 | 6,682 |
| JavaScriptCore | Mixed BMP | 3,237 | 3,304 | 3,472 |
| JavaScriptCore | ASCII | 4,490 | 4,171 | 4,760 |
| Wago | Mixed BMP | 3,212 | 2,810 | 3,045 |
| Wago | ASCII | 5,135 | 3,958 | 4,682 |

To reproduce the sweep, use the x64 build above with
`node corpora/first-match/build-copy-runs.mjs x64 --tiles`. Set
`COPY_RUNS_BULK=tiles` for the measurement and report. For replay,
extract the sample archive and pass its directory as the final
argument to the report script. It checks the input and Wasm hashes
before computing rates. The sweep includes 64 KiB and 1 MiB clean
spans and 1 MiB spans with a stop marker halfway through.
[Ryzen sweep samples and report](copy-run-results/x64/bulk-windows).
