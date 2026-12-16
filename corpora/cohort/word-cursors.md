# Shared cursors for SIMD-free streams

The transform lowers eligible vector maps to packed integer operations
or scalar floating-point lanes. The checked loop can use one of three
shared-cursor layouts:

| Layout | Address calculation |
| --- | --- |
| `forward` | Each base address plus a byte offset starting at zero |
| `end` | Each exclusive end address plus a negative byte offset |
| `relative` | One advancing destination pointer plus each source's fixed displacement |

All layouts retain the original address arithmetic modulo 32 bits, the
full-span checks, and the ordered fallback for unsafe overlap, tails,
and potentially trapping ranges. They apply to generated unary,
multi-input, and saturating stream helpers. Applications continue to use
AssemblyScript SIMD builtins.

The benchmark pairs all 24 programs at 64 KiB and 1 MiB on V8,
JavaScriptCore, and Wago. It uses the pinned Twitter fixture, stock
SIMD, handwritten SIMD, and the matched SIMD-free pointer-loop
control. The manifest records Wasm hashes and which exported bodies
changed. ARM64 uses the existing speed profiles to select stream
helpers. The AMD64 experiment explicitly enables a common set of
stream helpers in all three SIMD-free schedules and their control.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/cohort/word-cursors.sh build "$arch"
atock -t bench -d 'as-simd: full-cohort shared SWAR cursors' -e 6m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/cohort/word-cursors.sh measure "$arch"
out="build/word-cursor-layout/$arch"
node corpora/cohort/report-word-cursors.mjs "$out/results" "$out"
```

For AMD64, cross-build the Wago runner by passing
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` to the build command, then
stage the modules, input, runner, and measurement scripts on the
target host. Set `AS_SIMD_WORD_CURSOR_LAYOUT` to `forward`, `end`,
`relative`, or `0` to choose the ordinary pointer loop.

## ARM64 Wago selection

The ARM64 Wago speed profile uses end-relative addressing for
three-input in-place Boolean maps, paired f32 maps with one load
and a constant add or multiply, and signed 16-bit saturating adds.

| Application kernel | 64 KiB vs pointer loop | 1 MiB vs pointer loop | MiB/s at 1 MiB |
| --- | ---: | ---: | ---: |
| RAID parity | 1.15× | 1.14× | 14,730 |
| Vector gain | 1.05× | 1.05× | 14,935 |
| Vector bias | 1.05× | 1.05× | 14,979 |
| PCM mix | 1.04× | 1.04× | 9,401 |

The 1 MiB SWAR rates were 39–74% of stock SIMD for these four
programs. Relative addressing also improved RAID parity, but
several other maps favored the existing pointer loops.
[M4 per-program rates](results/word-cursor-layout/arm64.md) ·
[Manifest](results/word-cursor-layout/arm64-manifest.json) ·
[Raw paired samples](results/word-cursor-layout/arm64-samples.tar.gz).

Run `node corpora/cohort/build-word-cursors.mjs arm64 verify-profile`
with the measured builds present to check the four selected export
bodies and run the alias and trap checks.

The AMD64 qualification also showed that layout choices depend on
the operation. With the experimental SWAR helpers enabled on Ryzen,
relative addressing improved Wago's RAID parity by 17% at both sizes.
At 1 MiB the same layout reached 0.97× the matched pointer loops
across Wago's 11 changed programs. Each tested JavaScript layout
also averaged about 1.00× across its changed programs at 1 MiB.
[Ryzen per-program rates](results/word-cursor-layout/x64.md) ·
[Manifest](results/word-cursor-layout/x64-manifest.json) ·
[Raw paired samples](results/word-cursor-layout/x64-samples.tar.gz).
