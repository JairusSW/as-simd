# Byte shifts in the public UTF-8 validator

The UTF-8 validator uses high nibbles as SIMD lookup indices. It expresses each high nibble as a 16-bit lane shift followed by a byte mask. The transform proves that the mask discards exactly the bits that cross byte boundaries and replaces the pair with an unsigned byte shift. The same rule covers wider shifts in either direction and signed right shifts whose sign extension is discarded by the mask.

The build stages unmodified utf-as from commit `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`, then compares plain AssemblyScript, the existing transform, and `AS_SIMD_BYTE_LANE_SHIFTS=1`. The automatic build is byte-identical to replacing the nibble helper by hand. A separate signed-byte shift and mask serves as a comparison. The M4 controls also use the previously measured boolean sign tests.

The capture includes three handwritten dirty-block schedules. `merged` uses one decision per 16-byte chunk and checks the previous chunk's incomplete sequence on the ASCII path. `merged-dense` adds the all-dirty shortcut to that schedule. `eager` validates all four chunks once a window contains non-ASCII input. The mixed fixture has no 64-byte windows with all four chunks dirty. More than
half of the dirty windows in Twitter have four dirty chunks. The eager schedule
improves the dense fixture on M4 but spends work validating ASCII chunks on the
mixed fixture. The independent oracle checks valid and malformed UTF-8, unaligned input, vector boundaries and memory traps. The build also compiles the original SIMD
validator with SIMD disabled and checks the resulting as-simd fallback against
the same oracle.

## Throughput

The integrated profile uses byte shifts, boolean sign tests, grouped ASCII runs
and merged carry branches when an ARM64 V8 or JavaScriptCore target matches the
validator loop. The carry merger proves that an ASCII chunk makes the saturated
difference zero. It moves the carry check to the next chunk's clean branch and
keeps the all-dirty shortcut. Application sources use ordinary SIMD instructions.

| Public validator, MiB/s | Plain SIMD | Prior transform | Byte shifts | Automatic | Handwritten merged with dense shortcut |
| --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max JSC, mixed text | 18,682 | 23,995 | 23,690 | 30,189 | 30,803 |
| M4 Max JSC, Twitter | 22,355 | 29,558 | 31,074 | 32,115 | 32,338 |
| M4 Max V8, mixed text | 16,538 | 18,308 | 19,479 | 19,954 | 20,644 |
| M4 Max V8, Twitter | 19,639 | 21,591 | 23,460 | 23,629 | 23,964 |

The mixed-text JavaScriptCore build reached 1.62× plain SIMD and 98% of the
handwritten throughput. Twitter reached 1.44× plain SIMD and 99% of the
handwritten throughput. These rates combine nine-sample medians from opposite
module orders. The M4 ran on AC power with other processes active. The
deployment hints alone emit byte-identical validator modules to the measured
automatic builds. Turning the new preset off and on kept the separate
24-program ARM64 module byte-identical on both JavaScript engines.

| Hub public validator, MiB/s | Mixed plain → automatic | Twitter plain → automatic |
| --- | ---: | ---: |
| Ryzen V8 | 13,842 → 14,055 | 13,966 → 14,091 |
| Ryzen JavaScriptCore | 18,041 → 18,042 | 17,695 → 20,298 |
| Ryzen Wago | 15,824 → 12,980 | 19,753 → 19,659 |

The Ryzen automatic column uses the same carry rule with wider shifts retained.
It is an explicit comparison profile on x64. Ryzen JavaScriptCore reached
23,015 MiB/s on mixed text with the handwritten schedule that omits the dense
shortcut, compared with 20,370 MiB/s with the shortcut.

For 64 KiB two-shard GF(256) recovery using widened arithmetic, byte shifts
improved the M4 from 5,587 to 6,580 MiB/s on V8 and 5,589 to 6,626 MiB/s on
JavaScriptCore. The lookup form changed by less than 1%. Ryzen lost 28% on V8
with the widened arithmetic source, and the x64 profile retains wider shifts.
[Paired samples](results).

## Reproduce

Use AssemblyScript 0.28.20, sibling utf-as and json-as checkouts, and the same [validator runner](../validator). On Hub, set `UTF_WAGO_RUNNER` to the executable built against Wago commit `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Change `arch` to `arm64` on the M4.

```sh
npm run build:transform
arch=x64
payloads=../json-as/assembly/__benches__/payloads
sh corpora/utf-as/byte-shift/build.sh "$arch" "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 byte shifts' -- \
  sh corpora/utf-as/byte-shift/measure.sh "$arch" "$payloads" "${UTF_WAGO_RUNNER:-}" shifts
python3 ~/benchmark-lock.py --wait --owner 'as-simd: complete UTF-8 validator schedules' -- \
  sh corpora/utf-as/byte-shift/measure.sh "$arch" "$payloads" "${UTF_WAGO_RUNNER:-}"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: automatic UTF-8 carry branches' -- \
  sh corpora/utf-as/byte-shift/measure.sh "$arch" "$payloads" "${UTF_WAGO_RUNNER:-}" transitions
sh corpora/utf-as/byte-shift/erasure.sh "$arch" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: byte shifts in GF256 recovery' -- \
  sh corpora/utf-as/byte-shift/erasure.sh "$arch" measure "$payloads/twitter.min.json"
node corpora/utf-as/byte-shift/report.mjs build/utf-nibbles "$payloads" build/utf-nibbles/results
```

Pass `corpora/utf-as/byte-shift/results` as the last argument to verify
archived samples against the rebuilt Wasm and input digests.
