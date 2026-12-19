These AssemblyScript sources are a minimal fixture from `utf-as` revision
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345` (MIT license). `utf8_swar.ts`
is the original module. `utf8.ts` contains only its two reachable strict scalar
functions. The isolated fixture lets the transform test run without a sibling
`utf-as` checkout.

Run `node corpora/utf-as/native-simdutf/check-swar-scope.mjs` after building the
transform. The check changes both unrelated and dependent declarations and
verifies that only the latter disable this rewrite. Run
`node corpora/utf-as/native-simdutf/check-swar-alpha-runtime.mjs` to compile a
renamed source inside a differently named package and compare output bytes,
overlap, and traps against the same source without the rewrite. The parser
check also covers two copies of the transcoder in one program. The new
`check-swar-relocation.mjs` additionally renames both the scalar provider and
packed transcoder, updates their import, and verifies that the default ARM64
Wago build retains identical optimized Wasm bodies, outputs, overlap, and
trap behavior. It runs through `check-swar-scope.mjs`. The full
runtime corpus still uses the pinned `utf-as` checkout and
`check-swar-transcode.mjs`.
