# Boolean SIMD tests in json-as and utf-as

See also the [normalized byte classifier corpus](projected-byte-sets.md),
which covers UTF-8 byte classes, hexadecimal digits, and token candidates.

A branch that asks whether a SIMD mask is zero only needs a single boolean. When the vector comes from comparisons, each lane is all zero or all one. The transform can test the vector directly with `v128.any_true` when the original bitmask samples every comparison lane. The `boolean` profile also handles arbitrary vectors by first isolating their lane sign bits.

The `lazy` profile also recognizes a conditional branch that saves the numerical bitmask in a local. It tests the comparison vector directly and builds the numerical bitmask only if the branch is taken. The miss path stores zero in the local. Comparisons and memory loads execute once in both profiles.

ARM64 V8 and JavaScriptCore enable this lowering at `-O3` for branches
from loops to labeled blocks. The standalone scanner's default build
matches the measured `lazy` module byte for byte. Set
`AS_SIMD_FAST_SIGN_TESTS=0` to build the control. The opt-in `lazy-if`
profile extends the same lowering to ordinary `if` expressions. Both
arms observe the original saved mask value.

The UTF-8 case calls the public utf-as validator on six documents. The JSON case parses and serializes complete typed Canada, CITM Catalog and Twitter models. It starts with the four-probe window-scanning profile, then compares `predicate` and `lazy` against that same build with the sign-test rule disabled. The sources come from the existing [utf-as validator](../utf-as/validator) and [json-as model preparation](../json-as/window-scan) corpora.

The standalone scanner uses a bounded UTF-16 window with its first hit at
varying offsets. The control extracts the lane mask on each iteration.
The hand-written version tests the predicate vector in the loop and
returns the first matching lane directly from the hit path.

## Throughput

These rates use the median of nine samples in each of two processes with
opposite module orders. The M4 ran on AC power with Docker and a virtual
machine active. The paired speedups agreed across orders on the 64 KiB
scanner. The two comparison columns for the scanner have
separate controls. Rates use scanned UTF-16 bytes for the scanner and
UTF-8 input bytes for the complete libraries.

| 64 KiB standalone scanner, MiB/s | Control → automatic lazy | Control → handwritten |
| --- | ---: | ---: |
| M4 Max V8 | 30,429 → 40,434 | 30,313 → 40,012 |
| M4 Max JavaScriptCore | 28,849 → 47,749 | 31,279 → 51,836 |
| Ryzen V8 | 26,951 → 25,198 | 27,203 → 27,259 |
| Ryzen JavaScriptCore | 42,845 → 35,431 | 43,597 → 49,843 |

The standalone automatic build reached 1.33× on M4 V8 and 1.63× on
M4 JavaScriptCore by gathering the lane index only on a hit. The
handwritten loop uses pointer addition in the bound and returns from
the hit branch directly. The automatic build keeps the subtraction
bound and the post-loop hit check from the input program.

On Ryzen, the full typed JSON results stayed within 2% of the existing
transform across all three documents and all three engines. For Twitter,
the paired lazy runs reached 1.002× on V8, 1.011× on JavaScriptCore and
0.986× on Wago. An initial post-emission comparison suggested a larger
JavaScriptCore gain. The direct compiler builds did not reproduce it.

The `predicate` and `lazy` typed-parser modules were byte-identical on
both architectures for Twitter. The standalone scanner exercised a
shape where the lazy rule changed the emitted loop.

| Public utf-as validator, MiB/s | Twitter control → boolean | Mixed text control → boolean |
| --- | ---: | ---: |
| M4 Max V8 | 19,719 → 21,812 | 16,164 → 18,493 |
| M4 Max JavaScriptCore | 23,325 → 29,820 | 17,426 → 23,651 |
| Ryzen V8 | 13,662 → 12,371 | 13,243 → 11,380 |
| Ryzen JavaScriptCore | 20,767 → 19,728 | 16,601 → 16,180 |
| Ryzen Wago | 20,370 → 18,996 | 14,351 → 13,489 |

M4 JavaScriptCore gained 28% on Twitter and 36% on the mixed-text
fixture. Its Canada result rose 3%. The Ryzen slowdowns and the wider
variation between M4 JavaScriptCore run orders keep the rule opt-in.
[Paired samples](results).

## Reproduce

Use AssemblyScript 0.28.20 and the pinned sibling checkouts described in the two corpora. From the as-simd root, prepare the pinned sources and build the profiles.

```sh
npm run build:transform
sh corpora/json-as/window-scan/prepare-models.sh
arch=x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: build text mask profiles' -- \
  sh corpora/text-masks/build.sh "$arch"
```

The build runs the validator's boundary and malformed-input checks against Node and verifies each JSON model's parsed output and exact reserialization. The capture runs both module orders and preserves engine and hardware metadata for the JavaScript engines. Use `arm64` on the M4. For Hub Wago captures, build the existing [validator runner](../utf-as/validator/wago.go) and [JSON model runner](../json-as/window-scan/wago.go) against Wago revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` and supply each executable as its suite's third argument. The same Wasm runs on each engine, except that the UTF-8 validator uses the matching engine hint.

```sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 mask branches' -- \
  sh corpora/text-masks/measure.sh "$arch" utf "${UTF_WAGO_RUNNER:-}"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: typed JSON mask branches' -- \
  sh corpora/text-masks/measure.sh "$arch" json "${JSON_WAGO_RUNNER:-}"
payloads=build/corpora/json-window/upstream/assembly/__benches__/payloads
sh corpora/text-masks/scan.sh "$arch" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: deferred JSON scanner' -- \
  sh corpora/text-masks/scan.sh "$arch" measure
node corpora/text-masks/report.mjs "$arch" "$payloads" "build/text-masks/$arch/results"
```

Pass `corpora/text-masks/results/$arch` as the last argument to verify
the archived data against rebuilt modules and input hashes.

For an ARM64 Wago correctness check of the scanner, build and compare
the Wago-specific control, lazy, and default modules. The default
matches the control.

```sh
sh corpora/text-masks/scan.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh build/text-masks/scan-wago
node -e 'require("fs").writeFileSync(process.argv[1], Buffer.from("a".repeat(32767) + String.fromCharCode(34), "utf16le"))' \
  build/text-masks/arm64/quoted.utf16le
AS_SIMD_STREAM_SWEEP_BYTES=65536 build/text-masks/scan-wago/wago build/text-masks/arm64 \
  build/text-masks/arm64/quoted.utf16le check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 sign-scan
```
