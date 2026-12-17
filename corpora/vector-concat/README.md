# Static vector array concatenation

[streams.ts](streams.ts) uses ordinary AssemblyScript SIMD operations to load vectors into static arrays, concatenate them, and write the result. `joinPair` concatenates two buffers, `joinThree` chains the static method, and `joinSlice` slices one buffer before concatenating it with another.

All three variants use AssemblyScript 0.28.21, `-O3`, and the incremental runtime. Stock uses the compiler's native SIMD path. The scalar control uses as-simd with `AS_SIMD_PACKED_CONCAT=0`. The optimized scalar fallback keeps eligible inputs and results inline and copies their 16-byte records using bulk memory.

## Reproduce

Install the repository's development dependencies and build the transform. For the Wago runner, copy [wago.go](../stream-order/wago.go) to a temporary Go module, require `github.com/wago-org/wago@v0.0.0`, and replace it with a local checkout at `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Build it with `go build -mod=mod -o wago .`. The measurement script also uses `node` for V8 and `bun` for JavaScriptCore.

From the repository root, set `arch` to `arm64` or `x64` and `runner` to the Wago runner path.

```sh
atock -t build -- npm run build:transform
atock -t build -- sh corpora/vector-concat/run.sh build "$arch"
atock -t bench -d "as-simd: vector concatenation" -- \
  sh corpora/vector-concat/run.sh measure build/vector-concat/results "$runner"
```

Each round processes 4 MiB of output. The runners compare output bytes between variants before timing, and report input and module hashes alongside samples. Compare rates using the geometric mean of the two order runs, each using median elapsed time. V8 and JavaScriptCore pair the optimized module with each baseline in a separate process, and Wago measures all three variants in each process.
