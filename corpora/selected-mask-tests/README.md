# Selected lane mask tests

The transform recognizes a native SIMD bitmask whose only purpose is to compare a fixed subset of sign bits with a constant. It checks those bits using `v128.any_true` after applying the selection and expected bits in SIMD. This avoids extracting a packed mask into a general-purpose register. It evaluates the original vector once and preserves the memory load width and traps.

[streams.ts](streams.ts) covers RGBA alpha, stereo PCM, 32-bit status patterns, and 64-bit metadata. The automatic ARM64 rule runs in the V8, JavaScriptCore, and Wago speed profiles. JavaScriptCore keeps its previous schedule for 64-bit lanes. The AMD64 speed profiles use the rule for selected 16-bit zero tests. Set `AS_SIMD_SELECTED_MASK_TESTS=0` to disable the rule or `1` to force it for experiments.

## M4 Max at 1 MiB

Rates are MiB/s of input, using the geometric mean of the median rates in the two process orders. V8 and JavaScriptCore pair the candidate with each baseline separately. Wago measures all four variants in each run. The scalar oracle checks counts independently before timing, including unaligned input, and tests a vector load that crosses the Wasm memory boundary.

| Runtime | Kernel | Stock SIMD → optimized | vs. stock SIMD | vs. transform with rule off | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | RGBA alpha | 26,883 → 46,650 | 1.74× | 1.47× | 1.25× |
| V8 | Stereo PCM | 31,513 → 53,262 | 1.69× | 1.38× | 1.41× |
| V8 | Status pattern | 22,472 → 47,105 | 2.10× | 2.00× | 1.48× |
| V8 | Metadata sign | 30,201 → 47,004 | 1.56× | 1.57× | 1.33× |
| JavaScriptCore | RGBA alpha | 23,655 → 46,932 | 1.98× | 1.75× | 1.19× |
| JavaScriptCore | Stereo PCM | 21,888 → 58,362 | 2.67× | 2.28× | 1.45× |
| JavaScriptCore | Status pattern | 27,057 → 46,991 | 1.74× | 1.46× | 1.18× |
| JavaScriptCore | Metadata sign | 40,886 → 48,003 | 1.17× | 0.96× | 1.15× |
| Wago | RGBA alpha | 19,483 → 37,203 | 1.91× | 1.75× | 1.40× |
| Wago | Stereo PCM | 19,359 → 39,056 | 2.02× | 1.80× | 1.47× |
| Wago | Status pattern | 23,900 → 37,901 | 1.59× | 1.43× | 1.41× |
| Wago | Metadata sign | 24,003 → 37,323 | 1.55× | 1.14× | 1.39× |

The table forces the rule in the optimized module to show the JavaScriptCore metadata regression. The default-build checks confirm its metadata code matches the control and the three other kernels match the optimized module. The handwritten SIMD variant spells out the vector test in AssemblyScript and builds without the transform.

## Ryzen 9 5950X at 1 MiB

Pinned to logical CPU 2, the stereo PCM kernel gained on all three runtimes. The other gathers had mixed results when forced, so the default retains their existing schedules.

| Runtime | Stock SIMD → optimized (MiB/s) | vs. stock SIMD | vs. transform with rule off | vs. handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 20,836 → 39,990 | 1.92× | 1.35× | 2.36× |
| JavaScriptCore | 20,949 → 38,952 | 1.86× | 1.36× | 1.76× |
| Wago | 15,591 → 34,811 | 2.23× | 1.69× | 2.30× |

[Raw samples and module hashes for both hosts](m4-ryzen.tar.gz) include all four kernels at 64 KiB and 1 MiB.

At `324096cc`, all 24 programs in the [application cohort](../cohort) passed the output oracle on both architectures. Rebuilt modules and inputs matched the archived timings for all 18 runtime, SIMD mode, and placement groups.

## SIMD-free lowering

In SIMD-free speed builds the transform checks the selected bits directly in the two 64-bit words. A vector local can also stay in word locals when all its uses lower, removing allocations in the RGBA and PCM loops. The AMD64 JavaScriptCore and Wago profiles keep the earlier reduction for mixed patterns that read boxed inputs. Set `AS_SIMD_WORD_SELECTED_MASK_TESTS=0` to isolate the change or `1` to force the competing reduction.

The table uses 1 MiB inputs. Each stock, polyfill, and control ratio uses its own paired run. Optimized throughput is from the pair with stock SIMD. On M4 Max the status test beat stock SIMD on all three runtimes while the RGBA and PCM kernels still benefited from hardware SIMD. Ryzen retained the largest gains against direct polyfill.

| Host | Runtime | Kernel | Optimized MiB/s | vs. stock SIMD | vs. direct polyfill | vs. rule off |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | RGBA alpha | 14,174 | 0.52× | 72.56× | 75.27× |
| M4 Max | V8 | Status pattern | 38,750 | 1.72× | 67.57× | 1.71× |
| M4 Max | JavaScriptCore | Stereo PCM | 17,491 | 0.79× | 72.92× | 76.93× |
| M4 Max | Wago | Metadata sign | 34,011 | 1.47× | 69.68× | 1.57× |
| Ryzen 5950X | V8 | Metadata sign | 29,241 | 1.19× | 60.37× | 1.45× |
| Ryzen 5950X | JavaScriptCore | Stereo PCM | 9,622 | 0.45× | 64.77× | 64.42× |
| Ryzen 5950X | Wago | Stereo PCM | 5,085 | 0.42× | 53.85× | 53.05× |

[SIMD-free samples and module hashes](swar-m4-ryzen.tar.gz) contain both input sizes, both process orders, and all four kernels on both hosts. The forced mixed-pattern comparison lost to the control in some AMD64 runs, so automatic builds keep the previous reduction for boxed locals on the affected engines.

The transform suite passed at `f087c0c0`. The [24-program application cohort](../cohort) also passed on both architectures, with all 18 archived benchmark groups matching the rebuilt modules and inputs.

## Compare selected predicates in packed words

[predicates.ts](predicates.ts) uses ordinary AssemblyScript SIMD intrinsics. For RGBA alpha, the transform checks only the selected bytes of the input words. For the stereo threshold, it uses carries into unused lanes to check the left channel. Eligible local captures keep their packed representation and lose their temporary scratch writes. A selected lane needs room for its carry within the same word. Adjacent lanes and lanes at the end of a word use the existing comparison.

The table uses 1 MiB inputs. MiB/s are measured in the stock SIMD pair. The older SWAR lowering and [handwritten packed loops](predicates-hand.ts) run in their own pairs. Across both hosts the optimized output delivered 0.96–1.02× handwritten throughput at this size.

| Host | Runtime | Kernel | Stock SIMD → optimized (MiB/s) | vs. stock SIMD | vs. older SWAR | vs. handwritten |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | RGBA alpha | 26,967 → 38,797 | 1.44× | 2.75× | 0.96× |
| M4 Max | V8 | Stereo PCM | 32,011 → 24,357 | 0.76× | 1.52× | 0.98× |
| M4 Max | JavaScriptCore | RGBA alpha | 23,451 → 35,933 | 1.53× | 2.32× | 1.00× |
| M4 Max | JavaScriptCore | Stereo PCM | 22,219 → 25,421 | 1.14× | 1.44× | 0.99× |
| M4 Max | Wago | RGBA alpha | 19,721 → 28,965 | 1.47× | 2.31× | 0.97× |
| M4 Max | Wago | Stereo PCM | 19,238 → 21,777 | 1.13× | 1.76× | 1.01× |
| Ryzen 5950X | V8 | RGBA alpha | 23,467 → 25,189 | 1.07× | 4.02× | 1.02× |
| Ryzen 5950X | V8 | Stereo PCM | 20,985 → 17,386 | 0.83× | 2.18× | 1.01× |
| Ryzen 5950X | JavaScriptCore | RGBA alpha | 22,173 → 26,102 | 1.18× | 3.25× | 1.00× |
| Ryzen 5950X | JavaScriptCore | Stereo PCM | 21,766 → 15,809 | 0.73× | 1.59× | 0.99× |
| Ryzen 5950X | Wago | RGBA alpha | 16,791 → 15,029 | 0.90× | 3.16× | 1.01× |
| Ryzen 5950X | Wago | Stereo PCM | 15,510 → 10,220 | 0.66× | 1.69× | 0.99× |

[The predicate-fusion captures](predicates-m4-ryzen.tar.gz) include both host architectures, both input sizes, and both process orders. Set `AS_SIMD_WORD_MASK_PREDICATES=0` to retain the older SWAR lowering.

At `68459272`, the new SIMD-free modules passed every signed 16-bit sample in each stereo lane, load-boundary checks, and the transform suite. Both architectures also passed the [24-program application oracle](../cohort), and all 18 deployment groups matched archived Wasm and input hashes.

## Reproduce

Use AssemblyScript 0.28.21, Node 26.4.0, Bun 1.4.0, and Wago at `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Set `WAGO_DIR` if the Wago checkout is elsewhere. Set `arch` to `arm64` or `x64`.

```sh
atock -t build -- npm run build:transform
atock -t build -- sh corpora/selected-mask-tests/run.sh build "$arch"
atock -t build -- sh corpora/selected-mask-tests/run.sh runner
atock -t test -- sh corpora/selected-mask-tests/run.sh check "$arch"
atock -t bench -d "as-simd: selected lane mask tests" -- \
  sh corpora/selected-mask-tests/run.sh measure
```


To reproduce the SIMD-free comparison, use a separate build directory. Pass `--features all,-simd,-relaxed-simd` to `wasm-tools validate` for the polyfill, control, optimized, and default modules.

```sh
export AS_SIMD_MASK_TESTS_DIR="build/selected-mask-tests-swar/$arch"
atock -t build -- sh corpora/selected-mask-tests/run.sh build-swar "$arch"
atock -t build -- sh corpora/selected-mask-tests/run.sh runner
atock -t test -- sh corpora/selected-mask-tests/run.sh check "$arch" swar
atock -t bench -d "as-simd: SIMD-free selected lane mask tests" -- \
  sh corpora/selected-mask-tests/run.sh measure-swar
```


Use the predicate target to compare stock SIMD, the two SWAR lowerings, and handwritten packed words.

```sh
export AS_SIMD_MASK_TESTS_DIR="build/selected-mask-predicates/$arch"
atock -t build -- sh corpora/selected-mask-tests/run.sh build-predicates "$arch"
atock -t build -- sh corpora/selected-mask-tests/run.sh runner
atock -t test -- sh corpora/selected-mask-tests/run.sh check "$arch" predicates
atock -t bench -d "as-simd: selected predicate fusion" -- \
  sh corpora/selected-mask-tests/run.sh measure-predicates
```
