# Sliding-window fanout

The luma, PCM, and depth programs write a rendered stream and then
produce its three-sample lower and upper envelopes. All three buffers
are observable outputs. The three ordinary AssemblyScript loops use
unsigned byte, signed halfword, and signed word lanes respectively.

The transform can forward a rendered vector to as many as three
adjacent consumers. It keeps two adjacent vectors in registers and
shares the same shuffled inputs across both envelopes. A guard checks
the complete spans, disjoint output buffers, and producer inputs.
The final windows still use the caller's right-hand padding. The
original passes preserve writes and traps when the guard fails.

The comparison includes stock AssemblyScript SIMD, the previous
optimizer that forwards to the first consumer, and handwritten SIMD
with an eight-vector group. The candidate uses
`AS_SIMD_MAP_FORWARD_WINDOW=register8-large AS_SIMD_MAP_WINDOW_FANOUT=1`.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/window-fanout/run.sh build "$arch"
atock -t bench -d 'as-simd: window fanout' -e 3m -- \
  sh corpora/window-fanout/run.sh measure "$arch"
node corpora/window-fanout/report.mjs "build/window-fanout/$arch/results"
```

For x64, set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` when building the
runner on macOS, then stage the Wasm, runner, and input on the Ryzen host
with Node and Bun. The build verifies all profiles against an independent
lane oracle, including unaligned input, aliases between stages, tails,
and partial writes before a trap.
