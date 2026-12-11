# Packed JSON string serialization

This corpus measures the short and medium UTF-16 writers from json-as
`05a114f0f7223ee59513ea6c56a856933496fa58`. The source variants run after
the pinned json-as transform, so its existing record and escaping passes
see the original package. The payloads exercise three complete typed
models. The short-string benchmark repeats the clean one- to seven-unit
strings found in the same Twitter fixture.

The GP variant checks ASCII groups with packed integer arithmetic. The
SIMD variant places two overlapping endpoint loads in one vector for
classification and reuses the loaded words for the stores. The combined
variant also checks 8–15 unit strings with one combined SIMD predicate.
The candidate checks that source and destination stay on their respective
64 KiB pages and that forward writes cannot affect later reads. Cases
outside the fast path use the original writer.

The compatibility test compares exact escaped strings and checks
unaligned inputs, memory-page boundaries, overlapping spans, and partial
writes before traps. Set `AS_SIMD_PACKED_JSON_STRINGS=gp|simd|both` to
select the corresponding transform schedule.

## M4 Max measurements

| Workload | Runtime | Current transform → packed SIMD | Speedup |
| --- | --- | ---: | ---: |
| Short clean Twitter strings | V8 | 2,356 → 2,894 MiB/s | 1.23× |
| Short clean Twitter strings | JavaScriptCore | 1,795 → 3,173 MiB/s | 1.77× |
| Complete Twitter serialization | V8 | 3,972 → 3,897 MiB/s | 0.98× |
| Complete Twitter serialization | JavaScriptCore | 2,658 → 2,825 MiB/s | 1.06× |
| Complete CITM serialization | Wago | 2,228 → 1,971 MiB/s | 0.88× |

The GP and combined candidates did not consistently improve complete
serialization. The three schedules remain opt-in. The pinned ARM64 Wago
compiler failed register allocation for every Twitter build, including the
controls, and for the plain Canada build. The transformed Canada builds
compiled and ran, ranging from 306 to 310 MiB/s.
[JavaScript samples](results/arm64/js), [Wago Canada](results/arm64/wago-canada),
[Wago CITM](results/arm64/wago-citm).

## Ryzen 7 7800X3D measurements

The same packed SIMD variant on Hub, in MiB/s from the paired control and
candidate. Whole models use UTF-8 input bytes. The short-string kernel uses
UTF-16 input bytes.

| Workload | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Short clean Twitter strings | 1,426 → 1,818 | 1,193 → 2,027 | |
| Complete Canada serialization | 495 → 499 | 496 → 497 | 375 → 376 |
| Complete CITM serialization | 1,098 → 1,027 | 959 → 985 | 1,204 → 1,264 |
| Complete Twitter serialization | 1,188 → 1,236 | 1,086 → 1,120 | 3,104 → 2,845 |

All three models ran on x64 Wago. The short-writer gains were larger than
the gains on full models, and Wago's Twitter throughput fell by 8%.
The writer schedules remain opt-in. [Raw Hub samples](results/x64).

## Reproduce

Use AssemblyScript 0.28.20 and a sibling json-as checkout with installed
dependencies. Set `JSON_AS_DIR` to use another checkout. The build reads
the pinned commit without changing that checkout. Build the
[typed-model Wago runner](../window-scan#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
out=build/json-packed-strings
node corpora/json-as/packed-strings/build.mjs "$arch"
node corpora/json-as/packed-strings/check.mjs "$out/$arch/v8"/raw-{plain,gp,simd,both}.wasm
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed JSON strings' -- \
  sh corpora/json-as/packed-strings/measure.sh "$arch" "$out/results" "$WAGO_MODEL_RUNNER"
node corpora/json-as/packed-strings/report.mjs "$arch" "$out/results"
```

Use `arch=x64` on Hub. The report verifies input hashes, Wasm hashes,
and both module orders. Complete models report MiB/s of UTF-8 JSON
input. The short-string measurement reports MiB/s of UTF-16 input.

Set `JSON_MEASURE=js` or `JSON_MEASURE=wago` on both the capture and
report commands to run each independently. Set `JSON_WAGO_MODELS` to a
space-separated list to restrict Wago to the supported models. For ARM64
Canada, use `JSON_WAGO_MODELS=canada JSON_WAGO_PROFILES="control gp simd both"`.

Run `node corpora/json-as/packed-strings/verify.mjs "$arch" v8 simd` to
compare the automatic writer body with its handwritten counterpart and
rerun the correctness check.
