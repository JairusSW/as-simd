# Decimal digit schedules in the complete Canada serializer

The pinned json-as Canada model serializes 111,126 floating-point
coordinates using xjb-as. The formatter's fixed 16-digit path splits the
significand into four-digit groups, converts those groups into packed
digits, and widens the relevant ASCII windows to UTF-16. Four handwritten
variants exercise this part of the complete serializer:

- **GP** uses the existing two-word SWAR conversion for fixed-width digits.
- **Mixed** splits the four-digit groups in GP registers via multiply and
  shift, then uses the existing SIMD conversion for two-digit and single
  digit groups.
- **Packed32** moves the same four-digit split into two 32-bit divisions
  by a constant and packs the four results into one SIMD value.
- **Layout** uses a shuffle to insert the decimal point for coordinates with two
  or three integer digits and a long fractional part. It widens the resulting
  bytes with two SIMD stores and writes the final digits and padding with GP
  stores. An end-of-memory check preserves the original sequence on spans that
  can trap.

## Complete model throughput

Rates are MiB/s of UTF-8 source JSON on the Ryzen 7 7800X3D, calculated
from the median throughput in each of two processes with opposite module
orders. Each JS experiment has its own matched control. Wago runs one
interleaved cohort with all six profiles. The oracle checks the complete
typed output, and each candidate emits the same serialized bytes as its control.

| Variant | V8 current → variant | JavaScriptCore current → variant | Wago current → variant |
| --- | ---: | ---: | ---: |
| Plain SIMD | 446.46 → 462.27 | 477.25 → 445.31 | 372.41 → 356.68 |
| GP | 476.65 → 475.22 | 480.24 → 482.66 | 372.41 → 371.37 |
| Mixed | 478.98 → 485.15 | 484.06 → 479.95 | 372.41 → 371.37 |
| Packed32 | 473.56 → 468.51 | 471.86 → 473.60 | 372.41 → 374.94 |
| Layout | 468.09 → 467.07 | 479.85 → 476.23 | 372.41 → 372.96 |

The mixed path was 1.013× its V8 control. All four variants stayed within
1.3% of their matched controls across all three engines. They remain
benchmark variants. The direct formatter check covers both signs across all
binary64 exponent fields and 50,000 random bit patterns. It also compares
the decimal layout's destination bytes and partial writes before bounds
traps against the existing formatter. [V8 mixed](../../results/hub-json-float-node-mixed-forward.jsonl),
[JavaScriptCore mixed](../../results/hub-json-float-bun-mixed-forward.jsonl),
[Wago forward](../../results/hub-json-float-wago-forward.jsonl).

## Final decimal digit

The x64 V8, JavaScriptCore, and Wago speed profiles specialize the
final digit's high-word multiply-add by ten. The matcher proves the
limb arithmetic and works on independent AssemblyScript code.
`AS_SIMD_XJB_DECIMAL_CARRY=1` enables the wider constant-multiplier
experiment. The formatter check compares exact strings and writes
at the memory boundary. The Ryzen results cover numbers from Canada
and Lottie. [General matcher and rates](../../integer-affine/mul-add-high).

The earlier full-model Lottie build matched its control in V8 and
JavaScriptCore. ARM64 Wago revision `40aa8e2f` exhausted GP registers
compiling that serializer with RailIR and X8 pinning disabled.

```sh
npm run build:transform
sh corpora/json-as/float-digits/build-carry.sh
```

## Reproduce

Use AssemblyScript 0.28.20 and a sibling json-as checkout with dependencies
installed, including xjb-as 1.0.0. Preparation stages json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58` and verifies the formatter source
digest. Build the [Wago typed model runner](../window-scan#reproduce) from the
current Go source and set `WAGO_RUNNER` to the resulting binary.

```sh
npm run build:transform
python3 corpora/json-as/float-digits/build.py
window=build/corpora/json-window
payloads=$window/upstream/assembly/__benches__/payloads
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Canada float digit schedules' -- \
  sh corpora/json-as/float-digits/measure.sh build/json-float-digits "$payloads" \
    "$window/models" build/json-float-digits/results "$WAGO_RUNNER"
node corpora/json-as/float-digits/report.mjs build/json-float-digits "$payloads/canada.min.json" \
  build/json-float-digits/results
```

Use `corpora/results hub-json-float-` as the final two reporter arguments
to verify the archived samples against rebuilt binaries.
