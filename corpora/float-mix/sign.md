# Packed floating-point sign operations

The SIMD-free ARM64 transform packs two binary32 values in an integer word
for sign-only maps. It also combines ordered `abs` and `neg` operations
into a single sign-bit operation. For example, `neg(abs(x))` sets the sign
bit and leaves the exponent and fraction intact, including the payload of
a signaling NaN. This also applies to binary64.

When a binary32 expression applies one positive or negative power-of-two
scale and sign changes, the existing range check allows the transform to
adjust two exponents with one integer add or subtract, then apply the
combined sign bits. The original floating-point operations handle the
remaining exponents. The range check also prevents a carry or borrow from
reaching a neighboring binary32 value.

## Apple M4 Max

The numbers below are input MiB/s for the 1 MiB audio-range fixture.
SIMD is untransformed AssemblyScript with Wasm SIMD. The other builds use
the same source with SIMD disabled. Control disables only the new sign
rewrite. Each rate combines medians from both profile orders.

| Kernel | Engine | SIMD | Control | Fused | Fused / control |
| --- | --- | ---: | ---: | ---: | ---: |
| Audio envelope | V8 | 55,123 | 16,142 | 39,598 | 2.45× |
| Audio envelope | JavaScriptCore | 56,775 | 27,242 | 39,885 | 1.46× |
| Audio envelope | Wago | 27,393 | 9,540 | 23,648 | 2.48× |
| Negative magnitude, binary64 | V8 | 53,526 | 34,059 | 39,682 | 1.17× |
| Negative magnitude, binary64 | JavaScriptCore | 56,576 | 26,666 | 40,185 | 1.51× |
| Negative magnitude, binary64 | Wago | 27,670 | 16,113 | 23,737 | 1.47× |
| Rectified gain | V8 | 52,343 | 16,915 | 30,867 | 1.82× |
| Rectified gain | JavaScriptCore | 57,246 | 16,945 | 33,671 | 1.99× |
| Rectified gain | Wago | 27,417 | 9,441 | 18,558 | 1.97× |
| Invert and attenuate | V8 | 51,460 | 23,838 | 30,307 | 1.27× |
| Invert and attenuate | JavaScriptCore | 56,906 | 24,452 | 34,158 | 1.40× |
| Invert and attenuate | Wago | 27,135 | 13,910 | 19,966 | 1.44× |

The advantage over the SIMD-free control is largest for sign-only work.
Inversion with attenuation reaches roughly parity with the control on
the wide-exponent fixture because the sample sends the input to the
floating-point loop. Native SIMD leads every 1 MiB comparison. The
capture records power and concurrent processes in the JavaScript runs.

## Reproduce

```sh
sh corpora/float-mix/sign.sh build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed floating-point signs' -- sh corpora/float-mix/sign.sh measure
node corpora/float-mix/sign-report.mjs
```

The build checks every binary32 exponent with both signs, explicit
binary64 NaN payloads, overlaps and writes preceding traps. The timed
runner checks finite-input parity on all three engines. The
[raw capture](sign-arm64.tar.gz) includes the Wasm modules and all timed
samples at 64 KiB and 1 MiB.
