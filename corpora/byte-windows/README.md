# Overlapping byte windows

Each loop combines three neighboring input bytes for horizontal unsigned maximum, minimum or XOR parity. The plain SIMD and automatic variants compile the same AssemblyScript source. The handwritten version uses three overlapping 64-bit loads to reconstruct the three logical 16-byte vectors. A bounds check guards the fast path, with the ordinary sequence preserving individual load traps.

## Throughput

MiB/s of input for a 64 KiB prefix of the pinned Twitter fixture. Each number combines median rates from two fresh processes with opposite module orders. The JS variants use a separately paired SWAR control for each comparison. The SWAR build uses the packed arithmetic profile with the byte-extrema rule disabled. Hub saw concurrent Rust compilation during parts of the run. The M4 ran on battery with an active VM and desktop work.

| Host and engine | Operation | Plain SIMD | SWAR control | Optimized SWAR | Handwritten load reuse |
| --- | --- | ---: | ---: | ---: | ---: |
| Ryzen V8 | Maximum | 31,650 | 2,632 | 3,288 | 2,651 |
| Ryzen JavaScriptCore | Maximum | 28,972 | 2,688 | 3,438 | 2,621 |
| Ryzen Wago | Maximum | 15,783 | 2,639 | 3,271 | 2,619 |
| M4 Max V8 | Maximum | 47,871 | 4,639 | 5,958 | 4,759 |
| M4 Max JavaScriptCore | Maximum | 44,740 | 5,140 | 6,771 | 5,315 |
| Ryzen V8 | Minimum | 31,764 | 2,598 | 3,319 | 2,626 |
| Ryzen JavaScriptCore | Minimum | 26,399 | 2,722 | 3,429 | 2,679 |
| Ryzen Wago | Minimum | 15,684 | 2,634 | 3,303 | 2,644 |
| M4 Max V8 | Minimum | 48,166 | 4,651 | 5,982 | 4,845 |
| M4 Max JavaScriptCore | Minimum | 44,469 | 5,218 | 6,773 | 5,392 |

The packed comparison keeps each byte's borrow inside its seven low bits using the high bit as a guard. It then resolves the comparison from the original high bits and the guarded difference. It improved horizontal maximum by 24% on V8 and 20% on JavaScriptCore in the 24-program Ryzen SWAR cohort. The corresponding geometric means across all 24 programs were 1.007× and 1.009×. The packed profile enables this comparison on x64 and ARM64. Set `AS_SIMD_WORD_BYTE_EXTREMA=0` for the previous lowering.

The guarded six-load and three-load paths are selectable with `AS_SIMD_WORD_WINDOWS=direct` and `AS_SIMD_WORD_WINDOWS=1`, respectively. For XOR parity the three-load path retained only 47–61% of the SWAR control throughput across these engines. The lightweight byte comparison keeps the ordinary loads.

[Ryzen V8](../results/hub-byte-windows-extrema-node-forward.jsonl), [Ryzen JavaScriptCore](../results/hub-byte-windows-extrema-bun-forward.jsonl), [Ryzen Wago](../results/hub-byte-windows-wago-forward.jsonl), [M4 V8](../results/arm64-byte-windows-extrema-node-forward.jsonl), [M4 JavaScriptCore](../results/arm64-byte-windows-extrema-bun-forward.jsonl), [Ryzen cohort V8](../results/hub-window-cohort-extrema-node-forward.jsonl), [Ryzen cohort JavaScriptCore](../results/hub-window-cohort-extrema-bun-forward.jsonl).

## Reproduce

Build from the repository root with the pinned compiler and payload described in the [corpus instructions](../README.md#build-the-24-standalone-programs). Substitute `arm64` for `x64` and a suitable receipt prefix for `hub` on the M4.

```sh
npm run build:transform
sh corpora/byte-windows/build.sh x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: byte windows' -- \
  sh corpora/byte-windows/measure.sh x64 hub build/twitter.min.json
```

The build checks each module against plain SIMD. The Wago driver also compares every distinct kernel output against an independent byte-by-byte reference. In a temporary Go module, copy `wago.go`, require `github.com/wago-org/wago@v0.0.0`, replace it with the local Wago checkout, and run `go build -mod=mod -o byte-windows-wago .`. The recorded Wago revision was `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Pass the built Wasm directory, payload, order and revision to the runner. Use `check` for correctness only and time `forward` and `reverse` under the host lock.
