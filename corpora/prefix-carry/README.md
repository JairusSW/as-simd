# SIMD prefix carries

The corpus reconstructs complete vector groups of grayscale, RGB and RGBA
PNG Sub rows, stereo PCM deltas, and bytewise XOR deltas. These kernels
reset the carry at the start of each call. The PNG callers supply complete
vectors and handle the final partial vector separately.

Each ordinary SIMD source adds the prior block's carry before the
shift-and-add prefix. That puts all prefix stages on the inter-block
dependency chain. The transform recognizes the doubling sequence and
adds a repeated carry after the local prefix instead. The same rewrite
works for XOR scans. It checks every shuffle mask and keeps the existing
schedule if an intermediate result has another reader.

At 1 MiB on M4 Max, each cell gives automatic input MiB/s and the
speedup over plain AssemblyScript SIMD.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Grayscale PNG Sub | 9,743 · 3.36× | 14,243 · 5.01× | 5,110 · 2.69× |
| RGB PNG Sub | 11,006 · 3.04× | 14,512 · 4.03× | 6,863 · 2.94× |
| RGBA PNG Sub | 14,405 · 2.99× | 14,546 · 3.03× | 9,496 · 2.97× |
| Stereo PCM16 delta | 14,467 · 2.99× | 14,327 · 3.00× | 9,740 · 3.02× |
| XOR delta | 9,859 · 3.41× | 14,374 · 4.89× | 5,206 · 2.75× |

The handwritten carry-last schedule compiles to byte-identical Wasm
under the same settings. The ARM64 V8, JavaScriptCore, and Wago speed
profiles select the rewrite. Set `AS_SIMD_PREFIX_CARRY=0` to isolate it
or `AS_SIMD_PREFIX_CARRY=1` to try it in another SIMD speed build.

The build checks an independent scalar oracle, exact aliases, shifted
overlaps, and memory traps after earlier stores. It also checks that a
live intermediate and a different shift mask both keep their original
code. Wago compares each profile's results before timing. The host ran
on battery with background virtualization and desktop activity.
[Both sizes and all profiles](results/arm64-summary.jsonl),
[samples and host snapshot](results/arm64.tar.gz).

```sh
npm run build:transform
root=build/prefix-carry
sh corpora/prefix-carry/run.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: SIMD prefix carry' -- \
  sh corpora/prefix-carry/run.sh arm64 measure build/twitter.min.json "$root/runner/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
```
