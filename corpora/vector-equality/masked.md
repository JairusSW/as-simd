# Masked record counting without SIMD

The ARM64 SIMD-free speed profiles recognize full-record comparisons
against an integer fingerprint, including UTF-16 surrogate tags. When
the existing whole-module scratch proof succeeds, temporary high words
stay in locals instead of being published to a global. The record
scheduler then batches eight comparisons under one backedge.

If both halves of a record use the same mask and the expected bits lie
within that mask, the scheduler combines the two XOR differences before
applying the mask. Each record uses one mask operation. It keeps
separate masks when they differ or the expected value has bits outside
the mask. The original loop handles incomplete groups and spans that
could trap. The measured binaries contain no SIMD instructions.

## Apple M4 Max

These are 1 MiB results for the full-record UTF-16 surrogate-tag fixture.
Throughput counts UTF-16 source bytes. Stock SIMD uses the same
AssemblyScript fixture without the transform.

| Runtime | Optimized SWAR | vs. stock SIMD | vs. previous SWAR optimizer | vs. handwritten SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 52,661 MiB/s | 2.10× | 3.29× | 1.05× |
| JavaScriptCore | 56,957 MiB/s | 2.55× | 1.94× | 1.07× |
| Wago | 53,512 MiB/s | 3.03× | 3.91× | 1.26× |

At 64 KiB, the corresponding stock SIMD speedups were 2.12×, 2.63×,
and 2.65×. The four two-input equality exports stayed within about
2% of the previous SWAR speed profile at both input sizes.
The tests cover all 65,536 UTF-16 values in every record position,
valid and invalid mixed records, and page-edge traps. The standard
scratch tests also cover exported globals and reads across calls.
The default profiles reproduced the measured modules byte for byte.
The existing 24-program cohort passed its output checks, and its three
ARM64 SIMD-free modules were byte-identical with the pass on and off.
The host was on AC with a background VM.
[Raw captures and per-kernel rates](masked-record-arm64.tar.gz).

## Reproduction

The scripts compare the factored schedule with separate masks,
scratch privatization by itself, the previous SWAR profile, plain
SIMD, and handwritten SWAR. The `direct` receipt profile is the
scratch-only build.

```sh
npm run build:transform
AS_SIMD_MASKED_VERIFY_DEFAULT=1 sh corpora/vector-equality/build-masked.sh
node corpora/vector-equality/check-masked.mjs
bun corpora/vector-equality/check-masked.mjs
root=build/corpora/vector-equality
rev=227dfd64ddb3760ae8547eb69a27da38c6cd8676
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > "$root/twitter.min.json"
sh corpora/json-as/digit-runs/build-wago.sh "$root/full-wago-runner" corpora/stream-order/wago.go "$rev"
node corpora/vector-equality/full-input.mjs "$root/twitter.min.json" "$root/full-input.bin" 65536
node corpora/vector-equality/full-input.mjs "$root/twitter.min.json" "$root/full-input-1m.bin" 1048576
python3 ~/benchmark-lock.py --wait --owner 'as-simd: masked SWAR record counts' -- sh -ec '
  for schedule in unfactored factor; do
    for size in 65536 1048576; do
      fixture="$1/full-input.bin"
      if [ "$size" = 1048576 ]; then fixture="$1/full-input-1m.bin"; fi
      out="$1/masked-record-results/$schedule-$size"
      sh corpora/vector-equality/measure-full.sh arm64 "$fixture" "$out" "$size" "masked-$schedule"
      node corpora/vector-equality/report-full.mjs arm64 "$fixture" "$out" "masked-$schedule" > "$out/summary.jsonl"
    done
  done
' sh "$root"
```

Set `AS_SIMD_WORD_MASKED_RECORDS=0` to disable the pass. Use `scratch`
to retain only scratch privatization or `unfactored` to retain separate
word masks inside the grouped loop.
