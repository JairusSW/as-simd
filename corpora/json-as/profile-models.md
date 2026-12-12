# Complete json-as model profiles

The M4 V8 capture used the complete typed models at json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58` with as-simd at `34f5876c`.
The sampler retained eight outputs and recorded every 500 microseconds.
Percentages below use Wasm leaf samples. Inlined work is charged to its
caller.

| Parse workload | Wasm samples | Runtime samples | Largest individual function |
| --- | ---: | ---: | --- |
| Canada | 10,578 | 56% | `readCursorValue` for nested coordinate arrays (17%) |
| CITM Catalog | 2,004 | 64% | GC sweep interrupt (22%) |
| Twitter | 1,021 | 50% | `readCursorString` (22%) |

Runtime samples are frames in `~lib/rt/`. On Twitter, the serialized-range
string writer took 59 of 164 serialization samples. The smaller serialize
captures locate hot paths with less precision than the parse captures.

```sh
npm run build:transform
python3 ~/benchmark-lock.py --wait --owner 'as-simd: complete JSON profiles' -- \
  sh corpora/json-as/profile-models.sh arm64 2200
```

Set `JSON_AS_DIR` if the json-as checkout is outside the sibling
directory. The script stages the pinned source and writes the paired
Wasm, WAT and profiles to `build/json-model-profile`.
[M4 V8 samples](profile-models-results).
