# Equal-input residuals

These AssemblyScript kernels compute wrapping byte and halfword
differences, signed saturating halfword differences, and XOR residuals.
Corresponding equal values produce zero for all four operations.

The SIMD-free transform probes the inputs with 64-bit comparisons.
Once admitted, it compares every 64-byte group in a candidate run
before zero-filling the range. It uses packed arithmetic for
mismatches and preserves the ordered path for potentially trapping
spans and unsafe overlap. The native experiment uses scalar probes
and a SIMD comparison for every admitted 128-byte group. It keeps
the dense continuation in a separate function.

The Ryzen 9 5950X ran both module orders on V8, JavaScriptCore, and Wago.
The synthetic matched fixture has fifteen identical 4 KiB pages per
differing page. The striped fixture alternates identical and differing
pages, while the dense fixture has unrelated data throughout. Both
sweeps use aligned buffers and buffers offset by one byte.

## SIMD-free results

These are the aligned 1 MiB rates on the matched fixture. The paired
speedups use the previous SIMD-free transform as the baseline.

| Kernel | V8 MiB/s | Speedup | JSC MiB/s | Speedup | Wago MiB/s | Speedup |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Halfword residual | 11,679 | 1.64× | 17,678 | 1.76× | 13,365 | 1.81× |
| Clipped halfword residual | 3,335 | 1.02× | 14,577 | 3.95× | 2,208 | 0.79× |
| Byte residual | 15,415 | 2.56× | 18,972 | 2.14× | 12,501 | 3.91× |
| XOR residual | 16,252 | 1.09× | 20,097 | 1.23× | 15,253 | 1.94× |

The 1 MiB byte residual gained 1.52–1.73× on V8, 1.13–1.16× on
JavaScriptCore, and 1.27–1.71× on Wago even on dense inputs. The
experiment also changes the dense byte subtraction schedule by
grouping four vectors and sharing a cursor. The dense run scanner
rejects inputs before doing any fills. The clipped halfword control
on Wago already schedules the saturating stream and still wins.

## Mixed native results

Across the four 1 MiB matched maps with a one-byte offset, the
mixed schedule reached 2.25× stock SIMD and 1.09× the prior native
transform on Wago. Byte residual reached 21,993 MiB/s, 2.31×
stock SIMD and 1.57× the optimized SIMD-free schedule in the
same sweep. The mixed schedule reached 1.00× stock SIMD on V8
and 1.08× on JavaScriptCore across those four maps.

The AMD64 V8, JavaScriptCore, and Wago speed profiles enable the
SIMD-free byte residual by default. Its equality scanner starts at
64 KiB. `AS_SIMD_WORD_EQUAL_RUNS=1` selects the full SIMD-free
experiment, and `AS_SIMD_WORD_EQUAL_RUNS=0` disables equality scanning.
`AS_SIMD_MASK_RUNS=equal-residual` selects the mixed native experiment.

## Reproduce

Run the measurement on the target host. On the Ryzen host used for
these captures, logical CPU 2 was selected for the benchmark.

```sh
export AS_SIMD_EQUAL_RESIDUALS_DIR=build/equal-residuals/x64
atock -t test -- sh -ec '
  npm run build:transform
  sh corpora/equal-residuals/run.sh x64 build
'
atock -t build -- sh corpora/equal-residuals/run.sh x64 runner
atock -t bench -d 'as-simd: equal residual streams' -- taskset -c 2 \
  sh corpora/equal-residuals/run.sh x64 measure
sh corpora/equal-residuals/run.sh x64 report
```

For the second sweep, use a fresh output directory and set
`AS_SIMD_EQUAL_RESIDUALS_MIXED=1 AS_SIMD_PAIRED_SIZES=1048576`.
Run `sh corpora/equal-residuals/run.sh x64 qualify` with the first
set of builds to check that the default emits the measured byte
residual function and scanner.
The [Ryzen capture](results/ryzen-equal-residuals.tar.gz) contains
exact Wasm, raw timings, and fixture checksums for both sweeps.
