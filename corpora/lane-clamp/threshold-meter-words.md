# Packed render and threshold meters

The SIMD-free transform recognizes a saturating render followed by a
matching lane-count loop. It checks the full input and output spans,
then renders and counts in one pass over packed 64-bit words. Both
measured schedules consume one input vector and write one output vector
per iteration. The original passes handle forward overlap and potential
traps, where intermediate writes can be observed.

The count can use the rendered words or a translated cutoff on the
input. A clipped translation is monotone, so the compiler can compute
the input interval that satisfies the rendered comparison. Equality at
a clipping rail becomes a one-sided cutoff. A comparison over the
opposite signed ordering uses the rendered words.

Each byte or halfword bin receives at most two hits per vector. The
loop flushes after at most 64 vectors, widening byte bins before the
horizontal sum. The fixture checks every lane encoding, all-hit and
no-hit batches, the flush boundaries, overlap, and trap prefixes.

## ARM64 throughput

Rates are input MiB/s at 1 MiB on M4 Max. The first column of rates
compares stock SIMD with the measured schedule selected by the
ARM64 default. The last column compares to independently handwritten
packed-word render and count code. JavaScript comparisons use separate
pairs.

| Runtime | Meter | Stock SIMD → selected SWAR | vs handwritten SWAR |
| --- | --- | ---: | ---: |
| V8 | Highlight | 14,961 → 12,835 | 1.14× |
| V8 | Shadow | 15,607 → 11,137 | 1.12× |
| V8 | Upper PCM rail | 16,884 → 11,198 | 1.16× |
| V8 | Lower PCM rail | 17,129 → 9,696 | 1.13× |
| JavaScriptCore | Highlight | 14,094 → 13,499 | 1.04× |
| JavaScriptCore | Shadow | 14,445 → 10,799 | 1.04× |
| JavaScriptCore | Upper PCM rail | 15,149 → 11,839 | 1.02× |
| JavaScriptCore | Lower PCM rail | 15,305 → 9,590 | 0.98× |
| Wago | Highlight | 15,992 → 8,843 | 0.98× |
| Wago | Shadow | 16,089 → 7,948 | 1.09× |
| Wago | Upper PCM rail | 11,142 → 7,151 | 1.02× |
| Wago | Lower PCM rail | 11,218 → 7,449 | 1.08× |

The previous SIMD-free configuration took a separate render and scan
and reached 77–116 MiB/s across the same four programs. Counting from
the original input improved on counting from the rendered result by
3–18% on V8 and JavaScriptCore. Wago gained 3–22% on the shadow and PCM
meters. Its high-half brightening cutoff gained 10% by using the
rendered word, which is the ARM64 Wago preset for that pattern.

The default V8 and JavaScriptCore binaries match the measured input
schedule byte for byte. The default Wago assembly matches the measured
function bodies individually. The machine used AC power with background
VM and desktop activity. Each variant processed 8 MiB per round in both
orders, with Wago rotating all variants together.
[Raw samples and build hashes](threshold-meter-words-arm64.tar.gz)
include 64 KiB and 1 MiB.

## Reproduce

Use AssemblyScript 0.28.20 and the local Wago revision pinned by the script.

```sh
npm run build:transform
sh corpora/lane-clamp/threshold-meter-words.sh build
sh corpora/lane-clamp/threshold-meter-words.sh verify-default
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed render and meter' -- \
  sh corpora/lane-clamp/threshold-meter-words.sh measure
node corpora/lane-clamp/report-threshold-meter.mjs --words
```

Set `AS_SIMD_WORD_BIAS_METER=0` to disable this rule. The values
`source` and `output` select the two measured schedules. To replay the
archive, extract it into `build/threshold-meter-words` after building and
run the reporter.
