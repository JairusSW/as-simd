# Static vector array concatenation

[streams.ts](streams.ts) uses ordinary AssemblyScript SIMD operations to load vectors into static arrays, concatenate them, and write the result. `joinPair` concatenates two buffers, `joinThree` chains the static method, and `joinSlice` slices one buffer before concatenating it with another.

All three variants use AssemblyScript 0.28.21, `-O3`, and the incremental runtime. Stock uses the compiler's native SIMD path. The scalar control uses as-simd with `AS_SIMD_PACKED_CONCAT=0`. The optimized scalar fallback keeps eligible inputs and results inline and copies their 16-byte records using bulk memory.

## Reproduce

Install the repository's development dependencies and build the transform. Use `npm install --no-save assemblyscript@0.28.21` to reproduce the compiler version. For the Wago runner, copy [wago.go](../stream-order/wago.go) to a temporary Go module, require `github.com/wago-org/wago@v0.0.0`, and replace it with a local checkout at `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Build it with `go build -mod=mod -o wago .`. The measurement script also uses `node` for V8 and `bun` for JavaScriptCore.

From the repository root, set `arch` to `arm64` or `x64` and `runner` to the Wago runner path.

```sh
atock -t build -- npm run build:transform
atock -t build -- sh corpora/vector-concat/run.sh build "$arch"
atock -t bench -d "as-simd: vector concatenation" -- \
  sh corpora/vector-concat/run.sh measure build/vector-concat/results "$runner"
```

Each round processes 4 MiB of output. The runners compare output bytes between variants before timing, and report input and module hashes alongside samples. Compare rates using the geometric mean of the two order runs, each using median elapsed time. V8 and JavaScriptCore pair the optimized module with each baseline in a separate process, and Wago measures all three variants in each process.


## Results

The table shows input throughput for `joinPair` and speedups for all three kernels against stock AssemblyScript SIMD. The captures used Node 26.4.0, Bun 1.4.0, and the Wago revision above. The Ryzen run was pinned to logical CPU 2.

| Host | Input | Engine | Pair, stock → optimized (MiB/s) | Pair | Three | Slice |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| M4 Max | 64 KiB | V8 | 3,943 → 9,581 | 2.43× | 2.31× | 2.32× |
| M4 Max | 64 KiB | JavaScriptCore | 3,766 → 4,432 | 1.18× | 1.31× | 1.33× |
| M4 Max | 64 KiB | Wago | 1,455 → 4,136 | 2.84× | 2.46× | 3.02× |
| M4 Max | 1 MiB | V8 | 3,472 → 9,145 | 2.63× | 2.20× | 2.21× |
| M4 Max | 1 MiB | JavaScriptCore | 3,344 → 4,956 | 1.48× | 1.51× | 1.30× |
| M4 Max | 1 MiB | Wago | 1,502 → 4,326 | 2.88× | 2.21× | 2.94× |
| Ryzen 5950X | 64 KiB | V8 | 3,420 → 6,219 | 1.82× | 1.82× | 1.72× |
| Ryzen 5950X | 64 KiB | JavaScriptCore | 3,349 → 5,359 | 1.60× | 1.59× | 1.52× |
| Ryzen 5950X | 64 KiB | Wago | 1,234 → 2,055 | 1.66× | 1.85× | 2.20× |
| Ryzen 5950X | 1 MiB | V8 | 2,363 → 3,376 | 1.43× | 1.42× | 1.26× |
| Ryzen 5950X | 1 MiB | JavaScriptCore | 2,219 → 3,234 | 1.46× | 1.60× | 1.42× |
| Ryzen 5950X | 1 MiB | Wago | 1,173 → 2,005 | 1.71× | 1.77× | 1.71× |

The optimized fallback beat the scalar control by 7.71–23.16× across the measured cases. [Raw samples and module hashes](m4-ryzen.tar.gz).
