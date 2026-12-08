# Bounded UTF-16 string scans

The json-as scanner reads two 16-byte vectors per iteration and checks for quotes, escapes and control characters. The transform can combine four iterations into one vector reduction. On a hit it resumes the original loop to find the first matching code unit. It checks the memory span before grouped loads and retains the original loop for the tail and out-of-bounds spans. The standalone build checks every UTF-16 code unit against a scalar oracle and tests unaligned scans and trapping spans.

Set `AS_SIMD_GROUP_SCANS=1 AS_SIMD_WINDOW_SCAN_GROUPS=1` when compiling ordinary AssemblyScript with the transform. The experiment defaults to one entry probe. Set `AS_SIMD_WINDOW_SCAN_PREFIX=4` to run four original iterations before entering the grouped loop. Four probes recovered most short-scan throughput and still helped long scans. The experiment stays opt-in because the complete typed parsers gained little over the current transform and some short scanner lengths regressed.

## Throughput

Standalone scanner throughput at 64 KiB, in MiB/s of UTF-16 input. Each arrow compares the four-probe rule with a control in forward and reverse module order. The handwritten comparison uses the same four-probe loop, a SIMD bitmask on the combined predicates, and the existing transform with bounded scan grouping disabled.

| Host | Engine | Plain SIMD → grouped | Current transform → grouped | Handwritten with transform → grouped |
|---|---|---:|---:|---:|
| Ryzen 7 7800X3D | V8 | 25,424 → 50,358 | 27,482 → 50,243 | 50,186 → 51,784 |
| Ryzen 7 7800X3D | JavaScriptCore | 40,010 → 54,626 | 47,307 → 56,760 | 54,983 → 57,482 |
| Apple M4 Max | V8 | 38,973 → 56,054 | 39,009 → 56,054 | 52,254 → 58,717 |
| Apple M4 Max | JavaScriptCore | 51,589 → 55,981 | 51,599 → 56,054 | 49,281 → 57,148 |

At 48–96 bytes, the four-probe scan stayed within about 6% of the current transform. At 160 bytes the four-probe rule lost 6–20% across the measured configurations. The M4 Max was on battery with other processes active, so small differences need care. [Ryzen V8 samples](../../results/hub-json-window-scan-0-prefix4-node-forward.jsonl), [Ryzen JavaScriptCore samples](../../results/hub-json-window-scan-0-prefix4-bun-forward.jsonl), [M4 V8 samples](../../results/arm64-json-window-scan-0-prefix4-node-forward.jsonl), [M4 JavaScriptCore samples](../../results/arm64-json-window-scan-0-prefix4-bun-forward.jsonl).

Complete typed model parse throughput on Ryzen, in MiB/s of UTF-8 source JSON. Ratios for the JS engines are paired medians, combined geometrically across orders. Absolute rates are calculated separately from median times. The JS runner also verifies the typed output against an independent projection and checks exact reserialization. Wago checks exact reserialization against the plain SIMD build.

| Model | V8 current → grouped | JavaScriptCore current → grouped | Wago plain → current → grouped |
|---|---:|---:|---:|
| Canada | 478 → 479 (1.009×) | 473 → 472 (0.999×) | 373 → 379 → 373 |
| CITM catalog | 630 → 629 (1.004×) | 564 → 612 (1.000×) | 523 → 506 → 512 |
| Twitter | 742 → 740 (1.001×) | 807 → 735 (0.985×) | 589 → 593 → 588 |

The complete parser spends time constructing values and often exits the string scan before the grouped loop. The full-model rates therefore differ from the standalone scan. Against plain SIMD, Twitter with the four-probe profile measured 1.048× on V8 and 1.066× on JavaScriptCore. [Wago forward samples](../../results/hub-json-window-model-wago-forward.jsonl), [Wago reverse samples](../../results/hub-json-window-model-wago-reverse.jsonl).

## Reproduce

Build from the as-simd root with AssemblyScript 0.28.20. For the complete models, provide a sibling json-as checkout with dependencies installed or set `JSON_AS_DIR`. The preparation script stages source from commit `05a114f0f7223ee59513ea6c56a856933496fa58` into the ignored build directory.

```sh
npm run build:transform
sh corpora/json-as/window-scan/build.sh x64
sh corpora/json-as/window-scan/prepare-models.sh
for model in canada citm_catalog twitter; do
  sh corpora/json-as/window-scan/build-model.sh x64 "$model"
done

window=build/corpora/json-window
payloads=$window/upstream/assembly/__benches__/payloads
results=build/json-window/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: bounded JSON strings' -- \
  sh corpora/json-as/window-scan/measure.sh "$window/x64" hub "$results"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: full JSON models' -- \
  sh corpora/json-as/window-scan/measure-models.sh "$window/x64" "$payloads" "$window/models" "$results"
node corpora/json-as/window-scan/report.mjs hub "$results"
```

Use `arm64` in place of `x64` and `hub` for the standalone M4 build and capture. Pass `corpora/results` to the reporter to verify the archived receipts against the rebuilt binaries and payloads.

To measure Wago, build the Go runner with a temporary module, using a checkout of Wago commit `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Set `WAGO_SRC` to its absolute path before running these commands from the as-simd root.

```sh
wago_run=$(mktemp -d)
cp corpora/json-as/window-scan/wago.go "$wago_run/main.go"
(
  cd "$wago_run"
  go mod init json-model-wago
  go mod edit -require=github.com/wago-org/wago@v0.0.0 \
    "-replace=github.com/wago-org/wago=$WAGO_SRC"
  go build -mod=mod -o json-model-wago .
)
revision=$(git -C "$WAGO_SRC" rev-parse HEAD)
"$wago_run/json-model-wago" "$window/x64" "$payloads" check "$revision"
mkdir -p "$results"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Wago JSON models' -- \
  sh -c '
    for order in forward reverse; do
      "$1" "$2" "$3" "$order" "$4" > "$5/hub-json-window-model-wago-$order.jsonl"
    done
  ' sh "$wago_run/json-model-wago" "$window/x64" "$payloads" "$revision" "$results"
```
