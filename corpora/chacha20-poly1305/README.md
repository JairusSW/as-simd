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
the packed authenticator. On the measured Wago revision, set both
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
