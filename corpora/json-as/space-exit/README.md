# JSON indentation exits

The strict SIMD cursor in pinned json-as already loads a vector or a
64-bit word while skipping indentation. When a vector contains a
non-space, `AS_SIMD_JSON_SPACE_EXIT=mask` locates the first non-space
with a byte mask and trailing-zero count. The `word` profile transfers
the nonzero half to a GP register and finds the same position there.
Both profiles use the original 64-bit load for a short run after a
newline. The word XOR identifies the first non-space without a second
load.

The transform matches the pinned `skipCursorSpaces` body before
rewriting it. It preserves the bounds tests and their load widths.
The remaining scalar tail still handles spans shorter than a word.
Both profiles are opt-in.

```sh
npm run build:transform
node corpora/json-as/space-exit/check.mjs
```

The focused fixture checks all UTF-16 values in each of eight lanes,
both callers that specialize their vector and word loops, and
truncated spans at the end of linear memory.
It also builds the mask version with
`AS_SIMD_FIRST_LANE_WORDS=branch`. The general optimizer can replace a
guarded comparison-to-zero and bitmask with the GP lane search, without
the JSON-specific `word` profile.

## Classic models

The pretty Twitter fixture has 12,506 lines indented by at least
eight spaces, and pretty Canada has 56,526. Pretty Poet has none.
These fixtures give the vector path both a workload and a control
with shorter indentation.

Prepare the pinned source with the [Classic build](../classic#reproduction).
The matched build below uses the same json-as transform and wasm-opt
pipeline and varies only the indentation profile. Pass model names to
limit the build. With no names, it builds every Classic model.

```sh
sh corpora/json-as/space-exit/build.sh twitter canada poet
out=build/json-space-exit/models
inputs=build/json-classic/upstream/assembly/__benches__/payloads
node corpora/json-as/models.mjs "$out/twitter-space-0-v8.wasm" \
  "$out/twitter-space-word-v8.wasm" "$inputs/twitter.pretty.json" \
  "--schema=$out/twitter.schema.json" --validate --verify
```

The same command accepts `mask` and the minified input. For
JavaScriptCore, use Bun and the `jsc` modules. To check Wago, use the
[pinned Classic runner and code-generation settings](../classic#wago-correctness-follow-up).
Pass the two profile names `space-0-wago` and `space-word-wago` after
the model name. Use the shared host lock for timing.

The ARM64 V8 builds validated and produced identical serialized
models for both Twitter layouts. The full-module validator accepted
all three binaries with relaxed SIMD disabled. After wasm-opt, the
control was 679,115 bytes, the mask profile was 678,936 bytes, and
the word profile was 678,997 bytes. Throughput is unmeasured.
