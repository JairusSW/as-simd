# Short-prefix probes in the complete Twitter model

The guarded probes examine four UTF-16 units with SWAR or eight units
with a single SIMD load. The guard covers the original first 32-byte
read. A miss falls through with the original cursor. The split-pair
variant keeps both original SIMD loads and tests their halves in order.

On M4, the guarded probes reached 0.96–1.00× the V8 parse baseline and
0.98–0.99× on JavaScriptCore. The split pair reached 0.98× on V8 and
1.04× on JavaScriptCore. The default stays with the original scanner.
Every pair checked the complete typed result against the source and
compared exact serialized bytes.

## SIMD and SIMD-free throughput

These MiB/s rates cover the same complete input. Each candidate has
its own paired plain SIMD control. The SIMD builds use the ordinary
json-as SIMD source. Both JS engines run the same Wasm modules. The
as-simd candidates use the ARM64 V8 deployment hint with SIMD and the
ARM64 Wago hint for the SIMD-free build.

| Runtime and phase | Plain SIMD → as-simd with SIMD | Plain SIMD → as-simd without SIMD |
| --- | ---: | ---: |
| V8 parse | 934 → 980 | 948 → 959 |
| V8 serialize | 3,916 → 3,993 | 3,652 → 141 |
| JavaScriptCore parse | 1,018 → 1,043 | 990 → 923 |
| JavaScriptCore serialize | 3,235 → 2,991 | 3,564 → 164 |

The fallback module validated with SIMD features disabled. About 74%
of its V8 serialization samples were in Wasm allocator and GC
functions. Boxed lane operations and the range string writer also
appeared in the sample. The pinned ARM64 Wago compiler exhausted GP
registers on all seven complete modules before execution. For the Wago
check, use the [typed-model runner](../window-scan#reproduce) and pass
the module directory, payload directory, `check`, revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`, `twitter`, and a module
profile.

Enabling `AS_SIMD_WORD_ARITHMETIC=1` and `AS_SIMD_INLINE_WORDS=1` together
increased SIMD-free serialization throughput from 140 to 165 MiB/s on
V8 and 158 to 186 MiB/s on JavaScriptCore in separate paired runs.
The corresponding parse rates went from 944 to 1,006 MiB/s and from
917 to 1,003 MiB/s. [Packed fallback samples](packed-swar-results).

## Reproduce

Use a sibling json-as checkout with dependencies installed, or set
`JSON_AS_DIR`. The build stages json-as
`05a114f0f7223ee59513ea6c56a856933496fa58`.

```sh
npm run build:transform
sh corpora/json-as/string-entry/build-guarded.sh
out=build/json-short-prefix
python3 ~/benchmark-lock.py --wait --owner 'as-simd: complete Twitter probes' -- \
  sh corpora/json-as/string-entry/measure-guarded.sh
node corpora/json-as/string-entry/report-guarded.mjs "$out" "$out/results"
node corpora/json-as/string-entry/report-guarded.mjs "$out" "$out/three-modes" three-modes
node corpora/json-as/string-entry/report-guarded.mjs "$out" "$out/packed-swar" packed-swar
python3 ~/benchmark-lock.py --wait --owner 'as-simd: SIMD-free Twitter profile' -- \
  node corpora/json-as/profile-model.mjs "$out/twitter-swar.wasm" \
  "$out/upstream/assembly/__benches__/payloads/twitter.min.json" serialize "$out/twitter-swar.wat" 2400
```

[Guarded-probe samples](guarded-results), [three-mode samples](three-mode-results),
[SIMD-free serialization profile](simd-free-serialize-profile.json.gz).
