# Conditional vectors in the SIMD-free transform

An ordinary AssemblyScript conditional can choose which vector expression
to store. The SIMD-free transform captures the destination once, evaluates
the condition, and runs the corresponding packed-word store. The unselected
arm stays lazy, including any loads that would trap. A constant store offset
is preserved.

Conditional local initializers and assignments can also stay in two
word locals. Each branch evaluates its input and captures both words
before the join. The transform keeps the ordinary vector representation
when the local has a use it cannot lower to packed words.

The luma and PCM kernels each process one vector per block. Instrumenting
the AssemblyScript allocator at 64 KiB counted 12,288 temporary objects
per kernel with the previous lowering and zero with conditional stores
enabled. The test also checks shared output with displaced inputs, the
order of address and condition calls, and the output after a trap.
The [local-selection kernels](conditional-locals.ts) go from 14,336
`lumaLocal` and 12,288 `pcmLocal` allocations per 64 KiB to zero.

In the existing [fingerprint corpus](../map-fanout/fingerprint.ts),
the ARM64 V8 SWAR build with `HAND=1` and `SHIFTED=0` dropped from
28,672 to 24,576 allocations per 64 KiB in `previewFingerprint`.
`mixFingerprint` used 24,576 allocations in both builds. Both builds
matched the SIMD output on disjoint and overlapping spans.

Keeping conditional locals packed reduced `mixFingerprint` from 24,576
to 20,480 allocations per 64 KiB with conditional stores already enabled.
`previewFingerprint` stayed at 24,576. Both builds matched SIMD output.

Run the exact output and allocation comparison with:

```sh
npm run build:transform
node transform/__tests__/conditional-stores.test.mjs
```

The test emits the native SIMD module and both SIMD-free profiles under
`build/conditional-store-tests`. Set `AS_SIMD_WORD_CONDITIONAL_STORES=0`
or `AS_SIMD_WORD_CONDITIONAL_LOCALS=0` to select the corresponding
previous lowering in a SIMD-free build.

The paired runner compares stock SIMD, the previous SIMD-free lowering,
and the current SIMD-free lowering on V8, JavaScriptCore, and Wago:

```sh
sh corpora/lane-clamp/saturated-threshold.sh build conditional-gates
python3 ~/benchmark-lock.py --wait --owner 'as-simd: conditional store comparisons' -- \
  sh corpora/lane-clamp/saturated-threshold.sh measure conditional-gates
node corpora/lane-clamp/report-saturated-threshold.mjs --conditional
```

The [fingerprint helper study](../map-fanout/helper-branches.md) follows
the same pipeline through its compile-time-selected hash helpers.
