# SIMD JSON structural scans with carried escape parity

This corpus uses the public `JSON.Util.scanValueEnd` from json-as
`05a114f0f7223ee59513ea6c56a856933496fa58`. It times finding the end of
one complete JSON value. The measured operation includes scanning every
input code unit through the closing root and excludes typed model construction.

The installed scanner normally takes a scalar event path when a SIMD
window contains backslashes. The `escapes` variant computes the positions
after odd backslash runs with two independent word additions, then applies
the carried quote parity. A quote that looks escaped outside a string retains
the original ordered event checks. The `bits` variant also counts opening and
closing brackets directly from the packed lane masks when the root cannot
close in that window. It checks events in order when an early return is possible.

## M4 Max

Each cell is the previous transform and the four-vector `bits` schedule,
in MiB/s of UTF-16 input.

| Complete document | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada | 10,175 → 14,575 | 13,862 → 14,027 | 10,331 → 13,888 |
| CITM catalog | 6,864 → 13,160 | 10,286 → 12,860 | 7,856 → 9,796 |
| Twitter | 14,206 → 15,449 | 15,757 → 16,037 | 12,526 → 12,087 |

For the JavaScript runtimes, each cell below gives plain SIMD / SIMD-free
SWAR polyfill / automatic SIMD + SWAR, in MiB/s. Each profile was measured
against the previous transform in two fresh processes with opposite module
orders.

| Input | V8 | JavaScriptCore |
| --- | ---: | ---: |
| Canada | 10,431 / 4,461 / 14,575 | 13,753 / 4,975 / 14,027 |
| CITM catalog | 7,051 / 3,178 / 13,160 | 10,359 / 3,800 / 12,860 |
| Twitter | 14,616 / 4,444 / 15,449 | 16,016 / 4,786 / 16,037 |
| Escape-heavy array | 4,219 / 4,073 / 11,338 | 7,290 / 4,423 / 10,733 |
| Bracket-heavy array | 4,224 / 2,852 / 9,631 | 6,580 / 3,052 / 6,880 |

On the escape-heavy synthetic array, the candidate reached 2.73× on V8,
1.51× on JavaScriptCore, and 1.51× on Wago. The bracket-heavy synthetic
array reached 2.49×, 1.04×, and 1.10×, respectively.
[Raw M4 samples](results/arm64).

The ARM64 V8 and JavaScriptCore profiles select `bits` at `-O3`. Wago keeps
its previous default because the candidate slowed Twitter by about 4%.
Set `AS_SIMD_JSON_STRUCTURAL=0` to disable the rule or use `escapes` or
`bits` to force either schedule. The hand and automatic builds match
byte-for-byte with the same optimizer profile.

## Reproduce

Use AssemblyScript 0.28.20 and a sibling json-as checkout with dependencies
installed. Set `JSON_AS_DIR` to use another checkout. The build stages the
pinned revision without writing to that checkout. Build the
[Wago stream runner](../../stream-order#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
out=build/json-structural
node corpora/json-as/structural/build.mjs "$arch" auto
node corpora/json-as/structural/fixtures.mjs
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$out/$arch/v8/plain.wasm" "$out/$arch/v8/auto-escapes.wasm" "$out/$arch/v8/auto-bits.wasm"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: structural JSON scans' -- \
  sh corpora/json-as/structural/measure.sh "$arch" "$out/input" "$out/results" "$WAGO_STREAM_RUNNER"
node corpora/json-as/structural/report.mjs "$arch" "$out/input" "$out/results"
```

Use `arch=x64` on Hub. The `auto` build verifies emission against the
handwritten variants and checks the default profile. The compatibility
check covers 65,536 slash patterns with both carry states, malformed
quotes, slash runs crossing 64-unit boundaries, root exits, and traps.
The SIMD-free build validates with both SIMD and relaxed SIMD disabled.
