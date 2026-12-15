# 64-bit integer product streams

The same ordinary AssemblyScript SIMD source builds as stock SIMD and with
two portable as-simd schedules. The four kernels advance independent PCG
states, tag two record fields with different coefficients, multiply two input
streams lane by lane, and add a weighted input into another stream. Every
result wraps modulo 2⁶⁴. The handwritten control is a four-block GP loop.

The GP schedule uses native Wasm integer arithmetic for both lanes. The mixed
schedule alternates GP and SIMD blocks and issues the next SIMD computation
between the two independent GP lanes. The guard proves the complete spans and
safe forward overlap before moving any loads. The original SIMD loop still
handles short, unsafe, and trapping spans and the tail. Neither schedule needs
Wago Wide or any other plugin.

The compiler exposes immutable coefficients from local declarations and global
initializers before choosing a schedule. The matched native control runs the
same constant exposure, with SIMD products. For separate builds use
`AS_SIMD_I64_PRODUCT=gp`, `mixed`, or `control`.

```sh
arch=arm64 # or x64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/qword-products/run.sh build "$arch"
atock -t bench -d "as-simd: qword products" -e 3m -- \
  sh corpora/qword-products/run.sh measure "$arch"
node corpora/qword-products/report.mjs "build/qword-products/$arch/results"
```

On the build host, set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` for the
`x64` build when staging it for the Ryzen host. Timing uses Node V8, Bun
JavaScriptCore and the pinned Wago revision in the script. Every build checks
the generated SIMD fallback and exact bytes against a BigInt oracle, including
unaligned addresses, overlap and writes before a trap.

## Recorded runs

The [M4 Max report](results/arm64-report.md) and the
[Ryzen 9 5950X report](results/x64-report.md) give paired speedups and MiB/s
at 64 KiB and 1 MiB. The Apple run shared the machine with other system
activity recorded in its raw samples. The portable schedules remain opt-in.

The sample archives contain 52 captures per architecture. The build hash
files identify the exact input, runner, and Wasm modules. To reproduce a table
from the archive without rebuilding:

```sh
arch=arm64 # or x64
scratch=$(mktemp -d)
tar -xzf "corpora/qword-products/results/$arch-samples.tar.gz" -C "$scratch"
node corpora/qword-products/report.mjs "$scratch/results"
```
