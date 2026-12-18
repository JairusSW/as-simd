# Grouped ASCII in the utf-as validator

## Lookup-based validator recognition

The fixed-width SIMD and portable packed-word schedules recognize the
64-byte validator loop through its local and imported bindings. The
matcher checks the byte lookback shuffles, continuation thresholds,
nibble-table values, error accumulation, and scratch-buffer tail.
Helper names, import paths, and unrelated UTF-16 declarations can
vary. The corpus relocates and renames the validator, replaces its
dirty-block dispatcher with four unconditional chunk checks, and
changes the ASCII reduction. A separate fixture changes one lookup
flag and verifies that the original validator handles it.

The structural check compares UTF-8 verdicts, exported scratch bytes,
and memory traps against the original loop under the same Wasm feature
setting. It covers every adjacent byte pair, complete lead cases, and
all Unicode scalar values. The structural recognizer originally
preserved the native and portable modules from as-simd revision
`f08a0cce` byte for byte. The page-edge guard below changes the
portable entry point. The current structural check also verifies native
module identity on ARM64 and AMD64 for all three engine profiles.
[Hashes from the structural recognizer comparison](structural-defaults.json).

```sh
atock -t test -- sh -ec '
  npm run build:transform
  mkdir -p build/utf-validator-prior
  git archive f08a0cce transform/lib transform/package.json assembly | tar -xf - -C build/utf-validator-prior
  AS_SIMD_UTF_VALIDATOR_PRIOR=./build/utf-validator-prior/transform \
    node corpora/utf-as/validator/check-structural.mjs
'
```

## Portable page-edge traps

The packed-word driver checks a positive-length span in a scalar
wrapper before the vector fallback can allocate or reserve GC stack
space. For a span that exceeds the entry memory size, it reproduces the
native driver's scratch behavior and raises a Wasm bounds trap. A
missing full block leaves the scratch alone. A trailing copy first
zeroes the scratch. Short ASCII tails still probe before clearing it.
At the wasm32 4 GiB ceiling the wrapper leaves possible address
wrapping to the original driver.

V8 checked 4,608 consecutive page-edge calls on one instance per
profile. The prior portable validator aborted on the eighth call.
The bounded modules matched the native trap and scratch contents on
every call and kept memory size constant. Wago checks 2,048 calls per
module on a separate instance from the throughput fixtures.

Across six text and JSON fixtures, geometric-mean throughput stayed
within 1% of the prior portable validator in five host and engine
combinations. Ryzen Wago improved 3.1% overall. Individual workloads
varied more. Ryzen Wago's Canada fixture fell from 43,734 to 37,849 MiB/s,
while mixed text rose from 3,153 to 3,717 MiB/s.
[Per-fixture rates](page-edge-results.jsonl) and
[raw samples, module hashes, and trap checks](page-edge-samples.tar.gz).

```sh
atock -t build -- sh -ec '
  npm run build:transform
  sh corpora/utf-as/validator/build-page-edge.sh 793545ee
  sh corpora/json-as/digit-runs/build-wago.sh build/utf-page-edge/wago-build corpora/utf-as/validator/wago.go
'
inputs=../json-as/assembly/__benches__/payloads
atock -t bench -d 'as-simd: portable UTF-8 page edges' -e 2m -- \
  sh corpora/utf-as/validator/measure-page-edge.sh "$inputs" ./build/utf-page-edge/wago-build/wago
node corpora/utf-as/packed-words/report.mjs build/utf-page-edge "$inputs" build/utf-page-edge/results page-edge
```

## Grouped ASCII scanning

The utf-as SIMD validator loads four vectors and tests their combined sign bits.
On a clean block it incorporates any carry from the previous block and resets
that carry. The new transform recognizes this state transition and checks
two or four additional blocks at once. It preserves the final vector and pointer
locals and leaves dirty blocks and tails in the original loop. It only probes
within a verified private memory span. After a failed probe it waits 512 bytes
before trying again. The preset increases that delay when probes repeatedly
fail and resets it after a successful run.

Enable the rule with `AS_SIMD_ASCII_RUNS=1` and the deployment architecture and
engine hints. The x64 V8 profile uses 128-byte groups. JavaScriptCore and ARM64
use 256-byte groups. x64 Wago uses 256-byte groups with an offset relative to
the original base address. The explicit `1` preset uses adaptive retry.
The x64 and ARM64 Wago defaults use 256-byte relative-offset groups
with fixed retry. ARM64 reduces the sign bits to a boolean.
[Current throughput and reproduction](../native-dirty#ascii-probe-width-and-sign-test).
Explicit settings
`2`, `4`, `offset2`, and `offset4` select the measured schedules.
`AS_SIMD_ASCII_RETRY=512` selects the original fixed delay.
`AS_SIMD_ASCII_RETRY=0` disables the delay.

## Complete validation rates

The table shows plain SIMD → automatic schedule with fixed 512-byte retry in MiB/s. These are
complete UTF-8 validation calls over the minified documents. Each value is the
geometric mean of median rates from opposite module orders.

| Host and engine | Canada | CITM catalog | Twitter |
|---|---:|---:|---:|
| Ryzen V8 | 78,187 → 97,858 | 72,919 → 87,732 | 14,094 → 14,158 |
| Ryzen JavaScriptCore | 28,377 → 99,144 | 28,462 → 94,115 | 17,607 → 21,366 |
| Ryzen Wago | 47,106 → 90,772 | 45,446 → 85,839 | 19,759 → 20,714 |
| M4 Max V8 | 73,048 → 93,852 | 69,602 → 87,258 | 19,162 → 19,607 |
| M4 Max JavaScriptCore | 70,101 → 89,355 | 66,749 → 82,929 | 22,545 → 23,558 |

The selected automatic schedule was within 4.5% of the faster handwritten
width on all three documents and all five runtime and host combinations. It
was faster than both handwritten widths on the mixed-text fixture across
all five. The earlier half-GP, half-SIMD 256-byte probe was slower than the
best all-SIMD probe on all six Ryzen fixtures in both JS engines. On the dense
multilingual fixture, the selected schedules stayed within 1.5% of plain
SIMD. The M4 ran on battery with background desktop and compilation activity.
[Ryzen V8](../../results/hub-utf-validator-final-node-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-validator-final-bun-forward.jsonl),
[Ryzen Wago](../../results/hub-utf-validator-final-wago-forward.jsonl),
[M4 V8](../../results/arm64-utf-validator-final-node-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-validator-final-bun-forward.jsonl).

## Adaptive retry

The preset starts at a 512-byte delay after the first miss and doubles it after
each consecutive probe that skips no bytes, up to 8 KiB. A miss after any
successful group resets the delay to 512 bytes. The successful inner loop keeps
the original load schedule. This helped mixed text on all five runtime and
host combinations in the retry sweep.

| Mixed-text validation, MiB/s | Grouping disabled | Fixed 512 B | Fixed 4 KiB | Adaptive preset |
|---|---:|---:|---:|---:|
| Ryzen V8 | 13,687 | 13,145 | 13,595 | 13,413 |
| Ryzen JavaScriptCore | 18,354 | 16,215 | 17,778 | 17,705 |
| Ryzen Wago | 15,150 | 14,236 | 15,162 | 14,884 |
| M4 Max V8 | 16,623 | 15,466 | 16,035 | 16,152 |
| M4 Max JavaScriptCore | 18,962 | 17,446 | 18,270 | 18,013 |

Adaptive retry recovered 2–9% over the old delay on mixed text. Canada throughput
stayed within 3% of the fixed-delay result for all five combinations. On Ryzen
JavaScriptCore, adaptive retry reduced CITM throughput by 2.4% against fixed 512 B,
compared with 11.0% for fixed 4 KiB. The cost of the adaptive schedule was most
visible on Wago's Twitter run, where throughput went from 21,186 to 20,329 MiB/s.
[Ryzen V8](../../results/hub-utf-validator-retry-node-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-validator-retry-bun-forward.jsonl),
[Ryzen Wago](../../results/hub-utf-validator-retry-wago-forward.jsonl),
[M4 V8](../../results/arm64-utf-validator-retry-node-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-validator-retry-bun-forward.jsonl).

## Public UTF8.validateUnsafe

The same adaptive presets apply through the public dispatcher. Each entry
below is plain SIMD → preset in MiB/s, measured with the deployment hint for
that engine.

| Host and engine | Canada | CITM catalog | Twitter |
|---|---:|---:|---:|
| Ryzen V8 | 78,001 → 97,462 | 72,123 → 86,946 | 13,918 → 13,753 |
| Ryzen JavaScriptCore | 28,902 → 96,054 | 28,942 → 90,214 | 17,581 → 19,877 |
| Ryzen Wago | 46,103 → 86,009 | 45,613 → 78,297 | 20,634 → 20,429 |
| M4 Max V8 | 73,255 → 94,004 | 69,456 → 86,462 | 19,323 → 19,389 |
| M4 Max JavaScriptCore | 72,898 → 94,140 | 69,623 → 87,014 | 22,708 → 23,340 |

Mixed text still lost 2–8% through the public dispatcher. The host checks
matched Node's and Go's UTF-8 oracles, including malformed input.
[Ryzen V8](../../results/hub-utf-validator-public-node-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-validator-public-bun-forward.jsonl),
[Ryzen Wago](../../results/hub-utf-validator-public-wago-forward.jsonl),
[M4 V8](../../results/arm64-utf-validator-public-node-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-validator-public-bun-forward.jsonl).

## Reproduce

From the as-simd root, use AssemblyScript 0.28.20 and sibling utf-as and json-as
checkouts. The build extracts utf-as revision
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345` and keeps handwritten changes in
the ignored build tree. JavaScript uses Node's UTF-8 oracle for valid,
malformed and truncated input, including unaligned and random cases. A
Binaryen fixture checks all observable pointer and vector locals and that an
out-of-bounds access still traps. The build also checks the public
`UTF8.validateUnsafe` dispatcher with the rule enabled.

```sh
npm run build:transform
payloads=../json-as/assembly/__benches__/payloads
sh corpora/utf-as/validator/build.sh "$payloads" x64
dir=build/utf-clean
out=$dir/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 validation' -- \
  sh corpora/utf-as/validator/measure.sh "$dir" "$payloads" hub "$out"
node corpora/utf-as/validator/report.mjs "$dir" "$payloads" "$out"
```

Use `arm64` as the host argument to replay on M4. Both hosts used the same
Wasm for each measured schedule. Run the reporter with `corpora/results` as
its last argument to verify the original samples.

For Wago, build [wago.go](wago.go) in a temporary Go module against Wago
revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` using the
[corpus runner setup](../../stream-order#reproduce). Pass the binary's path
as the fifth argument to `measure.sh`. Wago verifies a valid and malformed
case for every document against Go's UTF-8 oracle. Its runner enlarges the
initial memory declaration before instantiation to match buffer placement
in the JS harness and records the hash of the original Wasm.

Pass `retry` or `public` as the sixth argument to `measure.sh` to reproduce
the retry sweep or the public dispatcher comparison. Use an empty fifth
argument if running only the JS engines.
