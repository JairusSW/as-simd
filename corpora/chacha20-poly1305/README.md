# ChaCha20-Poly1305 with packed authentication

This corpus uses the ChainSafe AssemblyScript implementation at
`75a7a23255ee3f752988ba1a508672c154163b70`. The library processes
complete messages in chunks through `sealUpdate` and `openUpdate`.
The benchmark times those Wasm calls, including initialization,
encryption or decryption, and tag computation. The harness compares
the resulting tag and ciphertext or plaintext with OpenSSL before
timing. The application’s tag comparison is outside the Wasm call.

The optimizer recognizes the pinned Poly1305 source and its imported
memory helpers and constants. It combines neighboring 13-bit limbs into
five 26-bit values, loads each message block in two integer words, and
reduces products modulo \(2^{130}-5\). This takes 25 limb products per
block, down from 100. It converts the state back at the end of the batch
so the existing update, finalization, and partial-block code can use it.
A span check confines the new loop to the public input buffer.

V8 and JavaScriptCore precompute the four wrapped key coefficients.
Wago's experimental schedule factors out the multiplication by five
from each wrapped sum, keeping fewer key coefficients live. The
ARM64 V8 and JavaScriptCore speed profiles select the optimizer at
`-O3`, with or without SIMD enabled. Set `AS_SIMD_POLY1305_WORDS=0`
to compare the previous profile. Set it to `1` to test on Wago. The
older Wago revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` failed
to allocate GP registers for the packed build. The timing runner
uses `40aa8e2f4d6be40040bc2dca142cf85482c389a0`.

## M4 Max results

The stock build uses the upstream scalar cipher and authenticator.
The four-block SIMD baseline uses the handwritten cipher in
[`stream4.mjs`](stream4.mjs), with a different ChaCha20 block in each
SIMD lane, vector XOR, and the upstream authenticator. This comparison
also compiles the same source with as-simd and packed authentication.
A single-block SIMD comparison, its matched transform control, and a
scalar-only packed build are also in the receipts.

Rates combine both module orders and count MiB/s of 64 KiB input.

| Runtime | Operation | Stock | Four-block SIMD | Four-block SIMD + packed GP | Gain over four-block SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Seal | 226 | 287 | **640** | **2.23×** |
| V8 | Open | 241 | 308 | **750** | **2.44×** |
| JavaScriptCore | Seal | 171 | 205 | **624** | **3.04×** |
| JavaScriptCore | Open | 176 | 212 | **691** | **3.25×** |
| Wago | Seal | 201 | 245 | **491** | **2.00×** |
| Wago | Open | 209 | 256 | **530** | **2.07×** |

Across four input sizes and both operations, the geometric means
against four-block SIMD were **2.26× V8**, **2.90× JavaScriptCore**,
and **1.96× Wago**. Keeping the upstream scalar cipher and applying
only the packed-word optimization reached 407, 389, and 327 MiB/s
for 64 KiB seals, respectively. The M4 ran on AC with active VMs.
[All sizes, raw samples, and host snapshot](results/arm64).

## Reproduce

Use AssemblyScript 0.28.20 and a sibling checkout of
`as-chacha20poly1305` containing the pinned revision. The build stages
it under `build/`. Build `wago.go` with the [stream runner setup](../stream-order#reproduce)
and Wago revision above. The measurement script generates an OpenSSL
oracle with Node and shares it with the other two runtimes.

```sh
npm run build:transform
arch=arm64
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/chacha20-poly1305/results/$arch
node corpora/chacha20-poly1305/build.mjs "$arch" ../as-chacha20poly1305
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ChaCha20-Poly1305' -- \
  sh corpora/chacha20-poly1305/measure.sh "$arch" "$out" "$WAGO_RUNNER" "$revision"
node corpora/chacha20-poly1305/report.mjs "$arch" "$out" "$revision"
```

The build checks single-call and segmented messages, ChaCha20 counter
overflow and preceding writes, and Poly1305 tags against an independent
BigInt implementation. It also checks that the selected defaults emit
the measured modules byte for byte. Pass `results/arm64` under this
directory to the reporter to replay the archived measurements.

## Automatic four-block encryption

The transform also recognizes the unmodified ChaCha20 source. It takes
the initial state and round assignments from the scalar core, groups
register dependencies in each half-round, and interleaves the four
independent column updates. Each SIMD lane represents a different
block. It transposes the four keystreams at the end and XORs them
directly into the output buffer. The pinned buffer layout proves the
input, output, key and counter are separate. The original scalar loop
handles the remainder and any group near counter overflow.

The ARM64 V8 and JavaScriptCore speed profiles use both rewrites at
`-O3` with `--enable simd`. Set `AS_SIMD_CHACHA20_STREAM=0` to isolate
the packed authenticator. Set `AS_SIMD_AEAD_OPEN=0` and
`AS_SIMD_AEAD_SEAL=0` to reproduce the two-stage build below. On the
measured Wago revision, set both
`AS_SIMD_CHACHA20_STREAM=1` and `AS_SIMD_POLY1305_WORDS=1`.

At 64 KiB, rates are MiB/s of input. The handwritten column uses the
previous four-block SIMD port with the packed authenticator. The
automatic column builds from the original library source.

| Runtime | Operation | Stock | Handwritten + packed GP | Fully automatic | vs stock |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Seal | 227 | 645 | **640** | 2.82× |
| V8 | Open | 240 | 748 | **744** | 3.10× |
| JavaScriptCore | Seal | 170 | 620 | **618** | 3.63× |
| JavaScriptCore | Open | 176 | 699 | **698** | 3.96× |
| Wago | Seal | 195 | 492 | **477** | 2.44× |
| Wago | Open | 206 | 523 | **498** | 2.42× |

At 257 bytes, the automatic build beat handwritten plus packed GP by
23% on V8, 16–19% on JavaScriptCore, and 7–10% on Wago. It keeps the
scalar path for the last byte and for the short authentication-key
setup. Across seven lengths and both operations the geometric mean
speedup over stock was 2.44× on V8, 2.88× on JavaScriptCore, and 1.98×
on Wago. The M4 ran on AC with background VM activity.
[All sizes and raw samples](results/auto-arm64).

Pass `auto` as the final argument to the build, measurement, and
report commands above and use a separate output directory. This
build also checks that the scalar-round matcher rejects changes to
any of its source dependencies, and verifies counter-wrap behavior on
both sides of the four-block boundary.

## Interleaved SIMD and GP authenticated decryption

The pinned AssemblyScript source stages ciphertext in two disjoint buffers.
The transform uses bulk copies for those buffers, then processes each 256-byte
group with four SIMD cipher lanes and sixteen packed GP authenticator steps.
It reads the original cipher rounds and keeps the Poly1305 recurrence in order.
The interleaved schedule distributes an authenticator step among the cipher's
column operations in each double round, then adds a step after the diagonal
operations in the first six rounds. The serial control runs the same cipher and
authenticator steps consecutively within each group and uses the same copies.

At 64 KiB, throughput was the geometric mean of two opposite-order process
medians on the M4 Max, in MiB/s of ciphertext.

| Runtime | Two optimized stages | Serial groups | Interleaved groups | Gain over serial groups |
| --- | ---: | ---: | ---: | ---: |
| V8 | 731 | 1,036 | 1,446 | 1.40× |
| JavaScriptCore | 686 | 1,037 | 1,532 | 1.48× |
| Wago | 495 | 975 | 1,423 | 1.46× |

At 1 KiB, interleaving improved over serial groups by 1.33× on V8, 1.35× on
JavaScriptCore, and 1.24× on Wago. Throughput measures the effect of the emitted
instruction order, including any changes in native code generation. The host
ran on AC with a busy background VM. At 64 KiB both process orders showed a
gain of 1.38–1.41× on V8, 1.48× on JavaScriptCore, and 1.44–1.48× on Wago.
[Raw timings, per-size rates, and host snapshots](results/pipeline-arm64).

The measured `interleave` kernel handles chunk sizes that are multiples of
256 bytes, with bounds on the chunk size, Poly1305 state, and ChaCha20 counter.
Other chunks use the existing path. The automatic ARM64 JavaScript profiles
now use the remainder support described below.
At 255 and 257 bytes in this build, Wago's fallback lost 7–9% against its
two-stage build. The bulk staging work below addresses short chunks. Use
`AS_SIMD_AEAD_OPEN=interleave` to select this kernel, `serial` for the matched
control, or `0` to disable the open kernel. The transform checks the pinned
AEAD, cipher, authenticator, and dependency sources before installing the
kernel.

Build and measure with `pipeline` as the suite argument. The streaming checks compare both
staging buffers and the cipher counter after each call. Wago and
JavaScriptCore check their measured modules against Node's OpenSSL fixtures.

```sh
arch=arm64
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/chacha20-poly1305/pipeline-results
npm run build:transform
node corpora/chacha20-poly1305/build.mjs "$arch" ../as-chacha20poly1305 pipeline
python3 ~/benchmark-lock.py --wait --owner 'as-simd: interleaved AEAD open' -- \
  sh corpora/chacha20-poly1305/measure.sh "$arch" "$out" "$WAGO_RUNNER" "$revision" pipeline
node corpora/chacha20-poly1305/report.mjs "$arch" "$out" "$revision" pipeline
```

## Partial groups

The remainder kernel interleaves each full 256-byte group and retains the
packed authenticator state for every remaining complete 16-byte block. The
original Poly1305 update buffers up to 15 trailing bytes, and the original
ChaCha20 stream code decrypts the final partial group into the output
buffer at the correct counter. The admission check accounts for
the final partial cipher block before changing either state.

The `tails` suite builds all three profiles from identical source paths.
These M4 Max measurements compare the original interleaved build to the
remainder build in MiB/s.

| Runtime | 257 bytes | 511 bytes | 4,097 bytes | 65,535 bytes | 65,536 bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 374 → 492 | 439 → 557 | 712 → 1,415 | 749 → 1,520 | 1,555 → 1,560 |
| JavaScriptCore | 323 → 436 | 376 → 499 | 620 → 1,386 | 662 → 1,526 | 1,541 → 1,545 |
| Wago | 179 → 264 | 228 → 331 | 384 → 1,178 | 415 → 1,439 | 1,456 → 1,471 |

At 65,535 bytes the remainder build reached 2.04×, 2.21×, and 2.87× the
two-stage control on V8, JavaScriptCore, and Wago, respectively. Timing was
on AC with background VM activity. Wago still lost about 9% against the
two-stage build at 255 bytes.
[Raw timings, per-size rates, and host snapshots](results/tails-arm64).

ARM64 V8 and JavaScriptCore select the remainder kernel automatically at
`-O3` with SIMD and both stage optimizations enabled. See the Wago settings
under bulk staging below. Checks cover all 256 remainders, segmented messages, staging
buffers, and counter overflow with matching side effects before the trap.
Substitute `tails` for `pipeline` in the build, measurement, and report
commands above. The `tails` build verifies that ARM64 V8 and JavaScriptCore
defaults match the measured remainder artifacts byte for byte.

## Interleaved authenticated encryption

Seal must produce ciphertext before it can authenticate it. The transform
encrypts the first 256 bytes, then overlaps authentication of each completed
group with encryption of the next. It processes the final group and any
suffix before digest. The existing cipher handles the partial group and the
existing Poly1305 update buffers the last 0–15 bytes. Both exported staging
buffers retain the bytes that upstream would publish.

At 64 KiB on the M4 Max, the following rates are in MiB/s. The serial and
interleaved kernels copy the same bytes and execute the same arithmetic.
Every variant uses the same previously optimized open path.

| Runtime | Two-stage seal | Matched serial | Interleaved seal | Gain over serial |
| --- | ---: | ---: | ---: | ---: |
| V8 | 649 | 1,084 | 1,544 | 1.42× |
| JavaScriptCore | 625 | 1,048 | 1,558 | 1.49× |
| Wago | 488 | 985 | 1,406 | 1.43× |

Both process orders confirmed the gains. At 512 bytes the combined change
improved throughput by 1.52× on V8, 1.53× on JavaScriptCore, and 1.40× on
Wago versus two-stage seal. Timing ran on AC with background VM activity.
[Raw timings, per-size rates, and host snapshots](results/seal-arm64).

The ARM64 V8 and JavaScriptCore speed profiles select interleaved seal at
`-O3` with SIMD and both stage optimizations enabled. The new kernel
accepts chunks of at least 512 bytes that pass the state, length, and counter
checks. This build's Wago fallback was 12–15% slower at 255 and 511 bytes.
The bulk staging work below removes those losses. Set `AS_SIMD_AEAD_SEAL=interleave`
to select it, `serial` for the matched control, or `0` to disable it.

Substitute `seal` for `pipeline` in the build, measurement, and report
commands above. The build verifies that ARM64 V8 and JavaScriptCore
defaults match the measured interleaved artifacts byte for byte. Checks
cover all 256 tail lengths, segmented ciphertext and tags, both staging
buffers, and counter-overflow effects.

## Bulk staging for short messages

The `dispatch` suite compares the two optimized stages, the previous
interleaved kernels, a caller-side length check, and the length check with
bulk staging. The checked staging copies the same bytes as the upstream
loops within the lengths of the pinned buffers. Open stages ciphertext
before authentication and decryption. Seal fills the ciphertext staging
buffer only after encryption succeeds. Oversized chunks retain the upstream
path, and the existing state and counter checks govern the interleaved
kernels.

At these short sizes on M4 Max, the following rates are in MiB/s.

| Runtime | Open 255 bytes, previous → bulk | Seal 511 bytes, previous → bulk |
| --- | ---: | ---: |
| V8 | 290 → 319 | 380 → 486 |
| JavaScriptCore | 256 → 293 | 362 → 457 |
| Wago | 158 → 183 | 205 → 281 |

On Wago, the length check alone reached 155 MiB/s for 255-byte open and
205 MiB/s for 511-byte seal. Bulk staging beat the two-stage build at
both sizes by 5% and 16%, respectively. At 64 KiB, the bulk build reached
1,467 MiB/s for Wago open and 1,434 MiB/s for Wago seal, or 2.90× and
2.98× the two-stage build. V8's 64 KiB open rate fell 1.5% against the
previous interleaved build. Timing ran on AC with background VM activity.
[Raw timings, per-size rates, and host snapshots](results/dispatch-arm64).

At `-O3` with SIMD and bulk memory enabled, the ARM64 V8 and JavaScriptCore
speed profiles select bulk staging automatically. For ARM64 Wago, selecting
`AS_SIMD_CHACHA20_STREAM=1` and `AS_SIMD_POLY1305_WORDS=1` also selects both
interleaved kernels and bulk staging on the measured Wago revision.
`AS_SIMD_AEAD_OPEN=0` and `AS_SIMD_AEAD_SEAL=0` explicitly disable those
kernels. `AS_SIMD_AEAD_DISPATCH=inner` reproduces the prior dispatch, `guard`
selects the length check alone, and `copy` selects bulk staging.

Substitute `dispatch` for `pipeline` in the build, measurement, and report
commands above. The build checks the generated ARM64 default artifacts
against the measured bulk staging artifacts. Correctness checks exercise
both operations across chunk boundaries and preserve the published buffers
and partial output on counter overflow.

## Pairing Poly1305 blocks

The transform precomputes `r² mod (2¹³⁰ − 5)` and updates the accumulator
with `(h + m₀)r² + m₁r`. This replaces two 16-byte updates with one
carry reduction. The single-block update handles an odd final block.
The `auth` suite builds without Wasm SIMD and checks tags against an
independent BigInt oracle. [Poly1305 recurrence and block encoding](https://www.rfc-editor.org/rfc/rfc8439.html#section-2.5.1).

These M4 Max rates are MiB/s at 64 KiB, including initialization, update,
and digest. Each rate combines medians from both execution orders.

| Runtime | Upstream | Previous packed words | Packed pairs | Gain over packed words |
| --- | ---: | ---: | ---: | ---: |
| V8 | 455 | 2,699 | 4,691 | 1.74× |
| JavaScriptCore | 282 | 2,366 | 2,934 | 1.24× |
| Wago | 370 | 2,346 | 4,134 | 1.76× |

The ARM64 V8 speed profile uses pairs from 128 bytes. JavaScriptCore uses
them from 1,024 bytes, following a 7% loss at 128 bytes with the lower
cutoff. Use `AS_SIMD_POLY1305_WORDS=pair` for the 128-byte cutoff,
`pair-large` for the 1,024-byte cutoff, or `1` for the single-block loop.
Wago can opt in on the pinned runner revision.

The `auth-tuned` build checks that the default on V8 and JavaScriptCore
matches the explicit measured preset byte for byte. The cutoff comparison
at 64 KiB reached 4,758 MiB/s on V8 and 2,671 MiB/s on JavaScriptCore,
gains of 78% and 23% over their previous packed loops. Wago with
`pair-large` reached 4,134 MiB/s, a gain of 78%. [Standalone samples](results/auth-arm64), [Selected cutoff samples](results/auth-tuned-arm64).

The `groups` suite tests both `AS_SIMD_AEAD_GROUPS=split`, which divides
the cipher rounds into two loops of six and four iterations, and
`AS_SIMD_AEAD_GROUPS=pair`, which interleaves eight paired authentication
updates with the cipher. At 64 KiB both alternatives stayed within 3%
of the established fused loop. The default keeps that fused schedule.
With the selected standalone authenticator for fallback work, seal and
open stayed within 1% at 64 KiB on all three engines. [Fused schedule samples](results/groups-arm64), [Default AEAD samples](results/groups-tuned-arm64).

Substitute `auth`, `auth-tuned`, `groups`, or `groups-tuned` in the build,
measurement, and report commands above. The fused schedule checks cover
all 256 suffix lengths, segmented messages, counter overflow, and OpenSSL
fixtures with all-zero and all-ones ciphertext.

## AMD64 group schedules

The AMD64 sweep compares upstream, handwritten four-block SIMD, the
handwritten cipher with packed authentication, separate optimized stages,
and several fused schedules. The serial schedule uses the same
four-block SIMD cipher, 26-bit Poly1305 arithmetic, staging, and tail
handling as the interleaved control. Both operations check complete
ciphertext or plaintext and tags against OpenSSL. A separate BigInt
oracle checks the standalone Poly1305 implementation.

The row-pair schedule holds two blocks in eight SIMD state vectors. Each
vector holds a row of four ChaCha words. Lane permutations switch
between column and diagonal rounds, and the final stores write the rows
in block order. The fusion interleaves eight integer Poly1305 updates
with each pair. The standalone cipher also uses the same row layout for
a complete two-block tail when the counter can advance safely. The
upstream scalar loop covers smaller tails and counter-overflow paths.

Use `AS_SIMD_AEAD_GROUPS=row2` with `AS_SIMD_CHACHA20_STREAM=row-tail`
to select the full row-pair candidate. The build checks the fused
functions and the two-block counter guard in WAT. The checked fixtures
include the 128-byte and 256-byte cipher boundaries, all 256 AEAD tail
lengths, segmented messages, staging buffers, and writes before a
counter-overflow trap.

The AMD64 speed profiles enable packed Poly1305 and the two-block
cipher tail automatically. With SIMD and bulk memory enabled, V8 and
Wago use split four-block rounds for the fused groups. JavaScriptCore
uses the two-block row layout. The AMD64 comparison uses Wago revision
`40aa8e2f4d6be40040bc2dca142cf85482c389a0`. Set
`AS_SIMD_CHACHA20_STREAM=0` and `AS_SIMD_POLY1305_WORDS=0` to restore the
prior AMD64 profile.

On Ryzen 9 5950X, the confirmed defaults reached these rates in MiB/s
for 64 KiB messages. The handwritten baseline uses a four-block SIMD
cipher and the upstream Poly1305 authenticator. Each result combines
medians from forward and reverse process orders.

| Runtime | Operation | Handwritten SIMD | Default as-simd | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| V8 | Seal | 267 | 1,137 | 4.27× |
| V8 | Open | 213 | 1,101 | 5.16× |
| JavaScriptCore | Seal | 143 | 641 | 4.47× |
| JavaScriptCore | Open | 107 | 650 | 6.06× |
| Wago | Seal | 73 | 840 | 11.47× |
| Wago | Open | 59 | 804 | 13.70× |

Across six message sizes from 255 bytes to 64 KiB, the lowest gains
against that baseline were 1.79× on V8, 2.16× on JavaScriptCore,
and 2.65× on Wago. In the schedule screen, the matched four-block
split schedule increased 64 KiB V8 seal throughput from 806 to
1,127 MiB/s and open throughput from 819 to 1,125 MiB/s. The serial
control used the same cipher layout, Poly1305 arithmetic, staging
copies, and tail handling. [Raw samples and verified rates](results/groups-ryzen.tar.gz).

```sh
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
atock -t build -- sh -eu -c '
  npm run build:transform
  node corpora/chacha20-poly1305/build.mjs x64 ../as-chacha20poly1305 groups-x64
'
atock -t build -- env GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
  sh corpora/json-as/digit-runs/build-wago.sh build/aead-wago \
  corpora/chacha20-poly1305/wago.go "$revision"
```

On the AMD64 timing host, put Node and Bun on `PATH`, and run the
measurement from the repository root with the built Wasm and Wago runner.

```sh
atock -a codex -t bench -d 'as-simd: AMD64 ChaCha20-Poly1305 group schedules' -e 4m -- \
  sh corpora/chacha20-poly1305/measure.sh x64 build/aead-results \
  build/aead-wago/wago 40aa8e2f4d6be40040bc2dca142cf85482c389a0 groups-x64
node corpora/chacha20-poly1305/report.mjs x64 build/aead-results \
  40aa8e2f4d6be40040bc2dca142cf85482c389a0 groups-x64
```

Use `groups-x64-tuned` for the build, measurement, and report to confirm
the defaults. The build checks that each default matches the explicit
schedule byte for byte.
