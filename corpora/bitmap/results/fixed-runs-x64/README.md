# Fixed-point run measurements

The benchmark ran on a Ryzen 9 5950X with Node 26.4.0, Bun 1.4.0, and
Wago built with Go 1.27.4. Each timed round had one call with a restored
input buffer. The two captures used identical fixtures and Wasm modules.

The 32-warmup comparison gives these geometric means across the six
fixture kernels and two alignments. The current transform controls for
all passes other than the fixed-point schedule. Stock is same-source
AssemblyScript with SIMD enabled.

| Engine | Size | Layout | vs current transform | vs stock SIMD |
|---|---:|---|---:|---:|
| V8 | 64 KiB | Two active bursts | 2.06× | 1.24× |
| V8 | 64 KiB | Dense | 0.99× | 0.61× |
| V8 | 1 MiB | Two active bursts | 0.99× | 1.12× |
| V8 | 1 MiB | Dense | 1.01× | 1.09× |
| JavaScriptCore | 64 KiB | Two active bursts | 1.56× | 0.98× |
| JavaScriptCore | 64 KiB | Dense | 1.00× | 0.95× |
| JavaScriptCore | 1 MiB | Two active bursts | 1.02× | 1.17× |
| JavaScriptCore | 1 MiB | Dense | 0.99× | 1.16× |
| Wago | 64 KiB | Two active bursts | 1.17× | 2.24× |
| Wago | 64 KiB | Dense | 1.01× | 2.02× |
| Wago | 1 MiB | Two active bursts | 1.01× | 1.41× |
| Wago | 1 MiB | Dense | 1.00× | 1.40× |

At 64 KiB on Wago, PCM magnitude with two active bursts went from
24,264 to 31,421 MiB/s against the current transform, and float magnitude
went from 25,332 to 32,234 MiB/s. These rates are geometric means of
the two alignment-specific median rates. The stock comparison on the
64 KiB JIT fixtures varied widely by kernel. At 1 MiB the new pass
averaged within 2% of the current transform on every engine and layout.
The pass remains opt-in.

The archives contain verified reports and paired samples from
[32 warmup rounds](warm-samples.tar.gz) and
[2 warmup rounds](initial-samples.tar.gz). Each manifest records the
source revision and SHA-256 hashes of the fixture inputs and modules.
Use the row for the fixture kernel named in the result path.

See the [corpus build and measurement steps](../../README.md#resuming-unary-maps-at-fixed-points).
