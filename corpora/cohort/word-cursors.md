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
