# utf-as vs native simdutf

Optimized utf-as beats native simdutf v9.5.1 on several inputs. In the
paired captures, the default profile won **9 of 20** comparisons on
M4 Max and **4 of 20** on Ryzen, counting V8 and JavaScriptCore in both
conversion directions. The best default result was **3.10× native**
for supplementary UTF-16 → UTF-8 on M4 JavaScriptCore. Native simdutf
won on Twitter JSON and Chinese HTML in both directions on both hosts.
The comparison uses simdutf's valid-input API, and each Wasm build
passed an exact output check before timing.

## Initial default profiles

On M4 Max, the initial as-simd defaults beat simdutf’s valid-input API on ASCII conversion in both directions, supplementary UTF-8 decoding, and Canada JSON encoding. JavaScriptCore also wins on supplementary UTF-16 encoding. Native simdutf leads on Twitter JSON and Chinese HTML in both directions.

- **Supplementary UTF-8 → UTF-16** reaches **11,646 MiB/s on V8** and **15,643 MiB/s on JavaScriptCore**, or **1.89×** and **2.52×** native simdutf. Against stock utf-as, the gains are **3.15×** and **3.81×**.
- **ASCII UTF-16 → UTF-8** reaches **107,819 MiB/s on V8** and **99,540 MiB/s on JavaScriptCore**, or **1.79×** and **1.69×** native simdutf.
- **Supplementary UTF-16 → UTF-8** reaches **11,995 MiB/s on JavaScriptCore** in the initial capture. The current ARM64 V8 default reaches **10,952 MiB/s** on supplementary-only input and **13,541 MiB/s** after an ASCII heading. Those are **2.90×** and **2.97×** native simdutf, respectively. [Sampled encoder results](#sampling-for-late-surrogate-runs).

### Apple M4 Max

Each cell gives stock utf-as / default as-simd / native simdutf valid input in MiB/s of input. The full captures also include simdutf’s validating API.

| Direction | Input | V8 | JavaScriptCore |
| --- | --- | ---: | ---: |
| UTF-8 → UTF-16 | ASCII | 47,439 / 46,936 / 39,480 | 46,507 / 46,573 / 39,370 |
| UTF-8 → UTF-16 | Supplementary | 3,692 / 11,646 / 6,157 | 4,102 / 15,643 / 6,216 |
| UTF-8 → UTF-16 | Canada JSON | 28,759 / 28,913 / 38,345 | 29,854 / 29,956 / 38,830 |
| UTF-8 → UTF-16 | Twitter JSON | 10,650 / 10,730 / 14,197 | 10,628 / 11,597 / 14,392 |
| UTF-8 → UTF-16 | Chinese HTML | 6,298 / 5,987 / 7,563 | 6,086 / 6,751 / 7,760 |
| UTF-16 → UTF-8 | ASCII | 40,615 / 107,819 / 60,092 | 46,348 / 99,540 / 58,792 |
| UTF-16 → UTF-8 | Supplementary | 1,160 / 1,106 / 3,793 | 1,519 / 11,995 / 3,868 |
| UTF-16 → UTF-8 | Canada JSON | 39,042 / 70,446 / 58,674 | 45,804 / 75,413 / 60,307 |
| UTF-16 → UTF-8 | Twitter JSON | 21,000 / 22,015 / 31,143 | 22,317 / 22,273 / 30,207 |
| UTF-16 → UTF-8 | Chinese HTML | 21,295 / 22,475 / 30,024 | 23,905 / 24,681 / 30,779 |

Captured December 12, 2026 on AC power with an active background VM. The Wasm builds used the same utf-as v0.4.0 source and AssemblyScript 0.28.20 with the transform at `5f8706b5`. Node 26.4.0 ran V8 and Bun 1.4.0 ran JavaScriptCore. Native simdutf v9.5.1 selected its `arm64` backend. Every implementation matched the expected output bytes and length before timing. Rates are based on the forward and reverse nine-sample medians. The harness and rate calculation are described below. [M4 raw samples](corpora/utf-as/native-simdutf/results/current-arm64)

The newer V8 default uses paired, interleaved SIMD and GP windows.
In a separate paired capture, it reached **13,589 MiB/s** on
supplementary decoding, or **1.94× native simdutf**. It reached
**2.06× native** when the supplementary run followed an ASCII heading.
[Interleaving results](corpora/utf-as/widen-loads#interleaving-simd-and-gp-operations)

### AMD Ryzen 7 7800X3D

The default AMD64 profile beat native simdutf’s valid-input API on
ASCII and Canada JSON in UTF-16 → UTF-8. V8 reached **1.12×** native
on ASCII and **1.14×** on Canada JSON. JavaScriptCore reached
**1.17×** and **1.08×**, respectively. Native led on all five
decoding inputs and on supplementary characters, Twitter JSON, and
Chinese HTML encoding.

Each cell gives stock utf-as / default as-simd / native simdutf valid
input in MiB/s of input.

| Direction | Input | V8 | JavaScriptCore |
| --- | --- | ---: | ---: |
| UTF-8 → UTF-16 | ASCII | 31,284 / 31,187 / 37,418 | 27,020 / 32,183 / 37,553 |
| UTF-8 → UTF-16 | Supplementary | 2,090 / 2,294 / 6,110 | 2,024 / 2,096 / 6,769 |
| UTF-8 → UTF-16 | Canada JSON | 29,181 / 28,439 / 32,061 | 26,543 / 29,293 / 36,909 |
| UTF-8 → UTF-16 | Twitter JSON | 9,605 / 10,494 / 16,326 | 10,054 / 11,005 / 16,090 |
| UTF-8 → UTF-16 | Chinese HTML | 6,507 / 6,954 / 11,543 | 6,832 / 7,084 / 11,602 |
| UTF-16 → UTF-8 | ASCII | 27,772 / 68,127 / 60,910 | 36,897 / 66,857 / 57,304 |
| UTF-16 → UTF-8 | Supplementary | 1,043 / 1,061 / 6,120 | 1,091 / 1,063 / 5,271 |
| UTF-16 → UTF-8 | Canada JSON | 26,960 / 67,175 / 59,064 | 35,476 / 65,814 / 61,179 |
| UTF-16 → UTF-8 | Twitter JSON | 15,450 / 17,772 / 30,715 | 21,755 / 20,667 / 30,866 |
| UTF-16 → UTF-8 | Chinese HTML | 14,709 / 16,704 / 23,312 | 19,118 / 18,017 / 24,168 |

Captured December 12, 2026 on Hub with background desktop activity.
The Wasm builds used the same sources and AssemblyScript revision as
the M4 capture. Node 26.10.0 ran V8, Bun 1.3.14 ran JavaScriptCore,
and GCC 13.3 built native simdutf v9.5.1, which selected its
`icelake` backend. Both engines passed byte and length checks on
each input before timing. The launch used Hub’s shared lock and the
persistent SSH socket. [Ryzen raw samples](corpora/utf-as/native-simdutf/results/current-x64)

### AMD64 supplementary schedules

The later paired Ryzen run compared all seven implementations in the
same process. For the supplementary-only input, rates in MiB/s were:

| Direction | Runtime | Default as-simd | SIMD code points | GP probe + SIMD | Halfword dot + SIMD | Native valid input |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| UTF-8 → UTF-16 | V8 | 2,301 | 7,627 | 7,602 | 7,636 | 6,836 |
| UTF-8 → UTF-16 | JavaScriptCore | 2,106 | 8,956 | 8,991 | 9,048 | 6,774 |
| UTF-16 → UTF-8 | V8 | 1,064 | 5,960 | 6,005 | 5,460 | 6,699 |
| UTF-16 → UTF-8 | JavaScriptCore | 1,066 | 5,289 | 5,299 | 6,335 | 5,032 |

The halfword dot improved JavaScriptCore’s supplementary encoding by
20% over code-point packing and reached 1.26× native. The same
rewrite lost 8% against code-point packing on V8. The candidates
also slowed Twitter JSON decoding by 8% on V8 and about 9% on
JavaScriptCore. The halfword-dot build cut JavaScriptCore’s Canada
JSON encoding rate by 8% against the default. These AMD64 schedules
remain opt-in. [Ryzen supplementary samples](corpora/utf-as/native-simdutf/results/supplementary-x64)

### AMD64 decoder gates

The follow-up compared three ways to enter the supplementary UTF-8
decoder. The continuation-mask gate finds runs after ASCII or BMP
text. A GP probe at input entry only finds runs at the beginning.
A GP reentry probe also finds later runs and incurs a cost on mixed text.

The table gives the previous as-simd rate and the continuation-mask
rate in MiB/s of input.

| Input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Supplementary | 2,289 / **7,759** | 2,097 / **8,918** | 1,907 / **11,371** |
| Supplementary after ASCII | 2,506 / **8,263** | 2,296 / **9,531** | 2,092 / **12,157** |
| Supplementary after BMP text | 2,409 / **7,273** | 2,212 / **8,278** | 2,005 / **10,034** |
| Alternating runs | 3,019 / **6,952** | 2,752 / **7,444** | 2,519 / **7,425** |

Wago gains **2.95–5.96×** on these four fixtures. Its continuation-mask
build gained on ASCII and Canada JSON and lost 1.8% on Twitter JSON
and 2.7% on Chinese HTML. This build is now the Wago AMD64 default
at `-O3`. It matches the measured Wasm byte for byte. The JS profiles
keep the gate opt-in because the continuation-mask builds slowed
Twitter JSON by about 8% on both engines. On pure supplementary text,
the JS continuation-mask builds were **1.16× on V8** and **1.33× on
JavaScriptCore** versus native simdutf's valid-input API.

Captured December 12, 2026 using Hub’s persistent SSH socket and shared
lock. System snapshots recorded background desktop activity and a Zig
process. Wago uses the same fixture bytes as the native comparison.
[Raw samples for all eight inputs](corpora/utf-as/native-simdutf/results/gates-x64)

The newer Ryzen 5950X comparison measured the isolated supplementary
entry against the previous utf-as builds. It reached **7,791 MiB/s** on
V8 and **8,185 MiB/s** on JavaScriptCore after an ASCII heading, while
complete JSON and HTML stayed near parity. The comparison did not
retime native simdutf. [Sampled AMD64 entry results](corpora/utf-as/widen-loads/README.md#sampled-entry-on-amd64).

### Wago

An earlier paired Ryzen run raised Wago’s UTF-8 decoding throughput from **2,044 to 9,365 MiB/s** for an ASCII heading followed by a supplementary run and from **2,483 to 6,575 MiB/s** for alternating runs. That batch measured stock utf-as against the optional fused decoder. The native simdutf comparison uses the batched V8 and JavaScriptCore harness. [Wago decoder measurements](corpora/utf-as/widen-loads/README.md)

On M4 Max, Wago’s new default packs supplementary runs with the SIMD
dot decoder and the code-point encoder. Its Wasm matched the measured
candidate byte for byte. Both directions matched an independent Go
reference for all five inputs.

| Conversion | Stock utf-as | Previous as-simd | New default |
| --- | ---: | ---: | ---: |
| Supplementary UTF-8 → UTF-16 | 2,227 | 2,252 | 9,576 |
| Supplementary UTF-16 → UTF-8 | 861 | 809 | 9,235 |
| Canada JSON UTF-16 → UTF-8 | 28,166 | 43,394 | 43,460 |
| Chinese HTML UTF-8 → UTF-16 | 4,506 | 4,830 | 5,056 |

Rates are MiB/s of input. The default reached **4.25×** and **11.42×**
the previous as-simd profile on supplementary decoding and encoding.
On the four other inputs, changes ranged from −1.2% to +4.7%. The
halfword-dot encoder measured 8,917 MiB/s on supplementary input,
3% below the default candidate. [Wago samples](corpora/utf-as/native-simdutf/results/wago-arm64)

The later paired-window decoder reaches **11,077 MiB/s** on
supplementary UTF-8 and is now the ARM64 Wago default. The encoder
keeps the measured code-point schedule. [Paired-window measurements](corpora/utf-as/widen-loads#paired-decoding-windows-on-arm64)

### Three-byte BMP encoding

The opt-in encoder specializes vectors whose eight UTF-16 lanes all
encode to three bytes. It packs the lead and middle byte together, then
uses two fixed shuffles to interleave them with the trailing bytes.
The existing UTF-8 length mask selects the branch, and both stores keep
the original offsets and padding writes.

| M4 Max, MiB/s of UTF-16 input | Stock utf-as | Prior transform | Handwritten | Automatic | Native valid input |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dense BMP, V8 | 4,486 | 4,622 | 5,346 | **5,621** | 9,187 |
| Dense BMP, JavaScriptCore | 4,992 | 5,033 | 5,896 | **5,611** | 9,159 |
| Dense BMP, Wago | 2,766 | 3,608 | 3,527 | **3,580** | |
| Chinese HTML, V8 | 21,243 | 22,550 | 22,128 | **22,955** | 29,893 |
| Chinese HTML, JavaScriptCore | 23,431 | 23,959 | 24,174 | **24,022** | 29,531 |
| Chinese HTML, Wago | 12,184 | 13,598 | 12,114 | **13,779** | |

Dense BMP improved 22% over the prior V8 transform and 12% on
JavaScriptCore. Native simdutf led both fixtures. The handwritten module
uses the stock encoder for other widths. The automatic module includes
the engine's existing supplementary and ASCII optimizations. The M4
capture ran on battery with background VM activity. This table measures
the packing rewrite by itself with `AS_SIMD_UTF_ENCODE_BMP=1`.
[Raw M4 samples for all six inputs](corpora/utf-as/native-simdutf/results/bmp-arm64)

Build the native addon and the pinned Wago UTF runner as described
below, then run:

```sh
npm run build:transform
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64
node corpora/utf-as/native-simdutf/check-bmp.mjs
out=build/utf-as-v-simdutf/bmp-results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: three-byte BMP UTF-16 encoding' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$WAGO_RUNNER"
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-bmp
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-bmp
```

### Mixed-width UTF-16 encoding

The encoder needs two bits for each UTF-16 lane to choose the UTF-8
packing table row. The transform combines the ASCII and two-byte
predicates in a vector, then extracts the alternating sign bits in one
operation. The generic `AS_SIMD_SELECT_LANE_MASKS=1` rule applies the
same rewrite to disjoint constant selections of SIMD lane masks.

| M4 Max, MiB/s of UTF-16 input | Stock utf-as | Prior transform | Handwritten mask | Automatic ARM64 profile | Native valid input |
| --- | ---: | ---: | ---: | ---: | ---: |
| Twitter JSON, V8 | 20,864 | 21,817 | 21,673 | **23,697** | 31,247 |
| Twitter JSON, JavaScriptCore | 23,202 | 23,041 | 24,271 | **24,658** | 30,874 |
| Chinese HTML, JavaScriptCore | 19,701 | 21,649 | 21,670 | **23,002** | 26,594 |
| Dense BMP, V8 | 4,332 | 4,512 | 4,693 | **5,995** | 9,038 |
| Mixed BMP widths, JavaScriptCore | 4,936 | 4,953 | 5,751 | **5,783** | 9,003 |
| Mixed BMP widths, Wago | 2,701 | 3,475 | 2,895 | **3,819** | |

ARM64 V8 selects both the packed mask and the earlier three-byte
shuffle. ARM64 JavaScriptCore and Wago select the mask alone. Each
default matches its measured Wasm byte for byte. The handwritten
module applies only the mask rewrite to stock utf-as. This batch ran
on battery with background VM activity. [Raw samples](corpora/utf-as/native-simdutf/results/encode-masks-arm64)

For the same comparison, pass `--masks` to the build and correctness
check above and `--encode-masks` to the measurement script and both
reporters. Use `AS_SIMD_UTF_ENCODE_MASKS=0` to reproduce the ARM64
encoder profiles in the earlier sections.

#### Advancing mixed-width stores from the SIMD mask

For each group of four BMP characters, an all-zero packing index
represents twelve UTF-8 bytes. Each set bit in the index removes one
byte from that total. The mixed-width loop can use the index bits it
already sends to the SIMD shuffle table to compute both store advances.
This removes the two scalar length loads. The shuffle lookups and
overlapping stores use the same addresses as before.

`AS_SIMD_UTF_ENCODE_LENGTHS=popcount` counts each index separately.
`AS_SIMD_UTF_ENCODE_LENGTHS=packed` uses a shared packed GP count with a
separate sum in each byte. The control keeps the existing length table.
All three builds use the same source and otherwise identical engine profiles.
The JavaScript check includes all 6,561 eight-lane width patterns and
compares the padding written by the optimized builds with the control.
The timing batch checks the output against native simdutf on both
JavaScript engines and against Go on Wago.

On M4 Max, neither arithmetic schedule improved the mixed-width
fixtures. The table shows MiB/s of UTF-16 input. Each rate combines
the medians from both module orders.

| Engine | Input | Length table | Two popcounts | Packed GP counts |
| --- | --- | ---: | ---: | ---: |
| V8 | Chinese HTML | 23,403 | 21,755 | 21,710 |
| V8 | Mixed BMP widths | 5,566 | 4,924 | 5,532 |
| JavaScriptCore | Chinese HTML | 27,697 | 26,586 | 25,958 |
| JavaScriptCore | Mixed BMP widths | 7,512 | 6,327 | 7,325 |
| Wago | Chinese HTML | 16,823 | 16,792 | 16,492 |
| Wago | Mixed BMP widths | 4,487 | 4,404 | 4,387 |

The length table stays the default. The arithmetic moves work onto
the dependency chain that computes the address of the second store.
That cost is a possible explanation for the measured regression.
The host ran on AC power with background VM activity.
[Timing receipts and summaries](corpora/utf-as/native-simdutf/results/encode-lengths-arm64.tar.gz)

```sh
export UTF_WASM_DIR=build/utf-encode-lengths
atock -t build -- sh -c 'npm run build:transform && node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --lengths'
atock -t test -- sh -c 'node corpora/utf-as/native-simdutf/compare.mjs check --encode-lengths && bun corpora/utf-as/native-simdutf/compare.mjs check --encode-lengths'
runner=build/utf-encode-lengths/wago
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/utf-as/threshold/wago.go
out="$UTF_WASM_DIR/results"
atock -t bench -d 'as-simd: UTF packing lengths' -e 3m -- sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$runner/wago" --encode-lengths
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-lengths
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-lengths
```

### Grouped three-byte BMP encoding

A scalar lookahead checks whether the input begins with a three-byte
character. A bounds-checked SIMD loop then handles 16 or 32 code units
at a time. It stops before a group containing a shorter code unit or
a surrogate, so the existing encoder handles the remainder and emits
errors as before. The grouped stores keep the original padding bytes.

On M4 Max, the dense three-byte input reached these rates in MiB/s of
UTF-16 input. Each rate combines the medians of both module orders.

| Runtime | Stock utf-as | Prior default | BMP pairs | BMP quads | Native simdutf |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 4,428 | 6,094 | 11,248 | **12,031** | 9,083 |
| JavaScriptCore | 5,029 | 5,862 | 14,924 | **15,496** | 9,140 |
| Wago | 2,791 | 3,968 | **6,075** | 6,696 | |

Wago selects pairs by default on ARM64 at `-O3`. The paired path
gained **53%** on dense BMP and **4%** on Chinese HTML over the previous
default. It lost **3.4%** on supplementary text. JavaScript engines
keep their previous defaults. The grouped V8 builds lost about
9% on Chinese HTML, and the JavaScriptCore builds lost about 47%
on ASCII. Set `AS_SIMD_UTF_ENCODE_BMP=pair` or `quad` to select an
experimental schedule, or `0` to disable BMP specialization. The
ARM64 Wago shipping binary matched the timed pair candidate.

The correctness checks exhaust all three-byte BMP code units and
compare exact output bytes across mixed widths, surrogate pairs,
malformed input, overlaps, and memory boundaries. The host was on AC
power with active background VMs. [Raw samples, rates, and module hashes](corpora/utf-as/native-simdutf/results/bmp-groups-arm64)

```sh
npm run build:transform
root=build/utf-as-v-simdutf
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --bmp-groups
node corpora/utf-as/native-simdutf/check-bmp.mjs --bmp-groups
sh corpora/json-as/digit-runs/build-wago.sh "$root/bmp-wago" corpora/utf-as/threshold/wago.go
out="$root/bmp-entry-results"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: grouped BMP UTF-16 encoding' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$root/bmp-wago/wago" --encode-bmp-groups
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-bmp-groups
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-bmp-groups
```

Build the native addon with the command below before the capture.
To replay the archive, extract it and point both report commands at
the directory containing the JSONL samples.

### Cold dispatch for dense three-byte text

The ARM64 V8 and JavaScriptCore defaults also try dense three-byte
prefixes before the public encoder's scalar fallback. On M4 Max,
`UTF8.encodeUnsafe` reaches **10,467 and 16,600 MiB/s** on dense text,
up **4.14× and 5.10×** from the previous as-simd builds. A short ASCII
heading followed by dense text reaches **10,390 and 16,085 MiB/s**.
[Store layouts, comparisons, and replay](corpora/utf-as/native-simdutf/bmp-stores.md).

ARM64 Wago now uses a separate BMP helper at the public encoder's scalar
fallback. Dense text reaches **5,574 MiB/s** against **1,526 MiB/s** with
the previous as-simd build. Twitter JSON and Chinese HTML matched the
previous throughput in the same batch.
[Wago results and replay](corpora/utf-as/native-simdutf/bmp-wago-fallback.md).

### Combining SIMD bit-field extraction

The UTF-16 encoder extracts the middle and lead bytes from the same
shifted halfword. The transform projects each mask directly onto its
destination bits and emits one shift per field. This also applies to
8-bit and 32-bit lanes. It preserves a trapping input load and keeps the
original extraction if the shared intermediate has other readers.

At `-O3`, the M4 Max profiles apply the rule by default on V8,
JavaScriptCore, and Wago. Rates are prior default → automatic in
MiB/s of UTF-16 input.

| Input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Mixed BMP widths | 5,164 → 5,540 (+7.3%) | 5,782 → 6,051 (+4.7%) | 4,024 → 4,253 (+5.7%) |
| Twitter JSON | 23,985 → 24,295 (+1.3%) | 25,017 → 25,298 (+1.1%) | 16,515 → 17,027 (+3.1%) |
| Chinese HTML | 23,568 → 23,932 (+1.5%) | 25,453 → 26,499 (+4.1%) | 15,739 → 16,031 (+1.9%) |

The complete encoder passed exact-output checks for all 6,561 sequences
of eight ASCII, two-byte, and three-byte lanes, including the malformed,
overlapping, and memory-boundary cases in the corpus. The capture ran
on AC power with active background VMs. The 24-program application
corpus compiled byte-identically with the rule on and off.
[Rates, samples, and module hashes](corpora/utf-as/native-simdutf/results/fields-arm64)

Set `AS_SIMD_LANE_FIELDS=0` to isolate the previous profile. Build the
native addon and the Wago runner as above, then use the same measurement
and report commands with `--encode-fields`. Use `--fields` in place
of `--bmp-groups` in the build and correctness commands.

### Comparing UTF-16 width bounds directly

The JavaScriptCore ARM64 speed profile rewrites a halfword test of the
form `(lane & 0xff80) == 0` as `lane < 128` in unsigned lanes. The same
proof applies to the encoder's 2,048 boundary. The transform derives
the boundary from the mask, evaluates the input once, and preserves
the full lane mask used by the packing table. The rule applies to
ordinary SIMD source independently of utf-as's source-specific passes.

The default JavaScriptCore binary matched the measured range variant
byte for byte. Rates are UTF-16 input MiB/s on M4 Max, from both
execution orders.

| Input | Stock utf-as | Prior optimizer | New default | Native simdutf valid input |
| --- | ---: | ---: | ---: | ---: |
| Canada JSON | 37,958 | 73,198 | 80,006 | 57,395 |
| Twitter JSON | 23,122 | 26,590 | 27,101 | 31,042 |
| Chinese HTML | 22,759 | 26,693 | 27,103 | 29,499 |
| Mixed BMP widths | 4,926 | 7,110 | 7,336 | 9,048 |

The V8 and Wago defaults retain their preceding classification. The
range candidate was 5.4% slower on Chinese HTML in V8 and 3.3% slower
on mixed BMP widths in Wago. The shifted form remains an experiment.
The host used AC power with concurrent virtualization and indexing.
The checks covered all 6,561 BMP width patterns, malformed UTF-16,
overlaps, and traps at memory boundaries. The 24-program standalone
JavaScriptCore cohort rebuilt byte for byte with the rule on and off.
[Raw samples and verified rates](corpora/utf-as/native-simdutf/results/encode-high-masks-arm64.tar.gz)

Set `AS_SIMD_VECTOR_HIGH_MASK=0` to disable the default. The explicit
`compare` and `shift` settings also exercise the rule on byte and
32-bit lanes. Build the native addon as described below before timing.

```sh
npm run build:transform
arch=arm64
root=build/utf-as-v-simdutf
out="$root/high-mask-results"
node corpora/utf-as/native-simdutf/build-bmp.mjs "$arch" --high-masks
node corpora/utf-as/native-simdutf/check-bmp.mjs --high-masks
sh corpora/json-as/digit-runs/build-wago.sh "$root/high-wago" corpora/utf-as/threshold/wago.go
python3 ~/benchmark-lock.py --wait --owner 'as-simd: high-bit lane classification' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$root/high-wago/wago" --encode-high-masks
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-high-masks
node corpora/utf-as/native-simdutf/report-wago.mjs "$arch" "$out" "$out" --encode-high-masks
```

### Delaying the UTF-16 surrogate mask

On a mixed UTF-16 block, the encoder now tests whether any lane is a
surrogate before collecting the positions. Blocks with only one-,
two-, and three-byte characters skip that mask extraction. The
surrogate branch still receives the original bits and preserves its
scalar fallback and malformed-input handling.

These are MiB/s of UTF-16 input on M4 Max, previous default → lazy
surrogate mask. Both execution orders were measured.

| Input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Twitter JSON | 24,130 → 24,559 | 25,851 → **27,200** | 16,304 → **16,827** |
| Chinese HTML | 23,776 → 24,870 | 26,900 → **28,150** | 15,123 → **15,998** |
| Mixed BMP widths | 5,529 → 6,071 | 6,205 → **7,272** | 4,230 → **4,530** |
| Dense three-byte BMP | 6,130 → 6,829 | 6,219 → **7,320** | 6,370 → 6,329 |
| Supplementary | 1,210 → 1,155 | 12,127 → 12,123 | 8,930 → 8,948 |

ARM64 JavaScriptCore and Wago select the lazy check at `-O3`.
V8 keeps its previous default because the supplementary fixture
lost about 4.5% with the lazy check. Native simdutf on Chinese HTML
measured 28,823 MiB/s in the V8 comparison and 30,473 MiB/s in the
JavaScriptCore comparison. Reusing the first ASCII mask improved
the dense BMP fixtures in several runs but cut ASCII throughput by
roughly half, so it remains an experiment.

The selected profiles match the timed Wasm byte for byte. The
correctness check covers all 6,561 BMP lane-width combinations
plus malformed input, overlaps, memory edges, and supplementary
characters. The M4 ran on AC with an active background VM.
[Raw samples](corpora/utf-as/native-simdutf/results/encode-probes-arm64.tar.gz).

```sh
npm run build:transform
root=build/utf-as-v-simdutf
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --probes
node corpora/utf-as/native-simdutf/check-bmp.mjs --probes
sh corpora/json-as/digit-runs/build-wago.sh "$root/bmp-wago" corpora/utf-as/threshold/wago.go
out="$root/encode-probes-results"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-16 encoder mask probes' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$root/bmp-wago/wago" --encode-probes
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-probes
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-probes
```

Build the native addon using the instructions below. The archived
samples can be extracted in place of the timing step. Set
`AS_SIMD_UTF_ENCODE_PROBES=0` to restore the earlier check, `lazy`
to select the delayed mask, or `reuse` to try ASCII mask reuse.

### Full masks in the public UTF-8 encoder

The public `UTF8.encodeUnsafe` surrogate-pair loop compares each UTF-16
lane with its expected surrogate class. It only uses the resulting mask to
check whether every lane matched. `AS_SIMD_FULL_MASKS=1` replaces an integer
equality mask followed by this full-mask check with a vector XOR and
`v128.any_true`. Other proven predicate vectors use the corresponding
lane `all_true` instruction. A byte predicate sampled only once per
halfword does not satisfy the rewrite's width check.

In the ARM64 V8 disassembly, the surrogate test uses `eor` and `umaxp`
before it branches. The previous test used a shift, narrowing, and
`pmull` to assemble the lane bits, followed by an extract and comparison.
This encoder emits the same Wasm under the existing integer-only
`AS_SIMD_WHOLE_EQUALITY=1` profile. The full-mask rule also handles ordered
and floating-point predicates while retaining their lane comparisons.

The public encoder measured the following MiB/s on dense supplementary
text on the M4 Max. Both module orders showed the improvement over the
previous transform. The host was on AC with an active background VM.

| Runtime | Stock SIMD | Previous as-simd | Full mask reduction | vs. previous |
| --- | ---: | ---: | ---: | ---: |
| V8 | 7,152 | 7,174 | 7,646 | 1.07× |
| JavaScriptCore | 7,913 | 8,743 | 10,281 | 1.18× |
| Wago | 6,572 | 6,384 | 7,352 | 1.15× |

Wago's ARM64 `-O3` profile now selects the integer equality rewrite
inside loops. The public encoder rebuilds byte-for-byte against the
timed Wago candidate. On the other five Wago fixtures, throughput ranged
from 0.994× to 1.025× the previous transform. V8 lost 5–6% on Twitter
JSON and Chinese HTML, and JavaScriptCore lost about 2% on Canada JSON.
The JavaScript profiles keep the rewrite opt-in. Set `AS_SIMD_FULL_MASKS=0`
to disable it on Wago. [Raw samples, environment, and per-input rates](corpora/utf-as/native-simdutf/results/full-masks-arm64.tar.gz).

The corpus calls the public encoder directly and compares all output
bytes with the same expected UTF-8 on all three engines. It builds stock
utf-as, the current transform, and the transform with mask reduction from
the same AssemblyScript source and compiler settings. The JavaScript check
also covers every supplementary code point and BMP characters interrupting
surrogate runs at each pair position in and around a full SIMD group.

```sh
npm run build:transform
root=build/utf-as-v-simdutf
AS_SIMD_UTF_NATIVE_CANDIDATES=full-masks sh corpora/utf-as/native-simdutf/build.sh
AS_SIMD_UTF_NATIVE_CANDIDATES=full-masks sh corpora/utf-as/native-simdutf/build.sh --wago
node corpora/utf-as/native-simdutf/compare.mjs check --full-masks
bun corpora/utf-as/native-simdutf/compare.mjs check --full-masks
sh corpora/json-as/digit-runs/build-wago.sh "$root/full-mask-wago" corpora/utf-as/threshold/wago.go
out="$root/full-mask-results"
python3 ~/benchmark-lock.py --wait --planned-minutes 2 --owner 'as-simd: public UTF-8 encoder mask reduction' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$root/full-mask-wago/wago" --full-masks
node corpora/utf-as/native-simdutf/report.mjs "$out" --full-masks
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --full-masks
```

Extract the archived samples into `"$out"` to replay both reports using
the rebuilt Wasm modules without taking new measurements.

### Continuation masks on mixed-width documents

The opt-in adaptive mask collector increased V8's UTF-8 → UTF-16
throughput on M4 Max by 7% for Chinese HTML and 5% for Japanese and
Russian HTML compared with the current production as-simd build.
Twitter JSON stayed within 1%. The capture measured the Wasm pair
directly. The native simdutf rates above come from separate captures.
[Paired results and reproduction](corpora/utf-as/fixed-width#collecting-continuation-flags-in-simd).

Looking up two mixed-width groups ahead reduced complete-document
throughput across the three runtimes. Deferring surrogate arithmetic
kept complete-document geometric means within 1.2% of the production
decoder and saved 54 Wasm bytes. Both alternatives remain experimental.
[Decoder dispatch measurements](corpora/utf-as/fixed-width#pairing-mixed-width-table-decodes).

### Direct halfword packing for three-byte UTF-8

The ARM64 Wago default now packs a leading run of three-byte characters
directly into UTF-16 lanes. On dense three-byte text it reached
**6,791 MiB/s**, or **1.74×** the previous as-simd decoder and **1.72×**
stock utf-as. The same prefix reached 9,924 MiB/s on V8 and 21,747 MiB/s
on JavaScriptCore as an opt-in schedule. On complete Chinese HTML, the
Wago default gained 3% over its previous transform.
[Paired Wasm results and reproduction](corpora/utf-as/fixed-width#packing-triplets-into-utf-16-lanes-on-arm64).

### UTF without Wasm SIMD on Apple M4 Max

The opt-in packed SWAR schedule transcodes four supplementary
characters at a time using 64-bit integer instructions. The table
shows MiB/s of input on the supplementary fixture. Both SWAR modules
were built with SIMD disabled. Native rates use simdutf's valid-input
API and come from the same process as the corresponding JS run.

| Direction | Runtime | Stock SIMD utf-as | Stock SWAR utf-as | Packed SWAR | Native simdutf |
| --- | --- | ---: | ---: | ---: | ---: |
| UTF-8 → UTF-16 | V8 | 3,730 | 2,113 | **8,152** | 6,295 |
| UTF-8 → UTF-16 | JavaScriptCore | 4,109 | 2,475 | **7,557** | 6,174 |
| UTF-8 → UTF-16 | Wago | 2,266 | 1,139 | **5,713** | |
| UTF-16 → UTF-8 | V8 | 1,160 | 2,545 | **8,395** | 3,811 |
| UTF-16 → UTF-8 | JavaScriptCore | 1,503 | 2,925 | **8,693** | 3,814 |
| UTF-16 → UTF-8 | Wago | 878 | 1,534 | **5,532** | |

Packed SWAR was **3.05–5.02×** as fast as stock SWAR for
supplementary decoding and **2.97–3.61×** for encoding. The JS
engines reached **1.22–1.30×** native simdutf on decoding and
**2.20–2.28×** on encoding. Against stock SWAR, decoding after
an ASCII heading improved **2.85–4.77×**. The decoder's existing
scalar loop still handles supplementary input immediately after
BMP text, so that case stayed within 5% of stock SWAR. Twitter JSON
and Chinese HTML encoding lost **7–14%** across the three runtimes,
so the schedule remains opt-in.

Captured December 12, 2026 on AC power with an active background VM,
using as-simd at `78414827`. Each runtime checked all eight inputs in
both directions before timing. The differential checker also covered
every supplementary code point, malformed input, overlapping buffers,
and memory page boundaries. [Raw samples](corpora/utf-as/native-simdutf/results/scalar-arm64)

### Reproduce the default profiles

The default capture supports macOS ARM64 and Linux AMD64. Use a separate
output directory on each host if you plan to collect the captures together.
The Chinese HTML fixture is downloaded separately by utf-as's
`npm run bench:fetch` command. This capture used the fixture with SHA-256
`528d8088bdbf2c21eb49f8c2f10c3d87b73c9d848f016eb44d01c7c9843684f2`.
On Linux the addon binds to its bundled simdutf so Node's own simdutf
symbols cannot change which implementation the comparison runs.

```sh
npm run build:transform
npm --prefix "${UTF_AS_DIR:-../utf-as}" run bench:fetch
sh corpora/utf-as/native-simdutf/build.sh
node corpora/utf-as/native-simdutf/compare.mjs check --current
bun corpora/utf-as/native-simdutf/compare.mjs check --current

out="build/utf-as-v-simdutf/current-$(uname -m)"
mkdir -p "$out"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: default utf-as vs native simdutf' -- sh -ec '
  runner=corpora/utf-as/native-simdutf/compare.mjs
  node "$runner" forward --current > "$1/v8-forward.jsonl"
  bun "$runner" forward --current > "$1/jsc-forward.jsonl"
  bun "$runner" reverse --current > "$1/jsc-reverse.jsonl"
  node "$runner" reverse --current > "$1/v8-reverse.jsonl"
' sh "$out"
node corpora/utf-as/native-simdutf/report.mjs "$out"
```

To compare supplementary-character schedules on AMD64 within the
same process, set `AS_SIMD_UTF_NATIVE_CANDIDATES=1` for the build.
Replace `--current` with `--supplementary` in the checks and
four timing commands, use a separate output directory, and pass
`--supplementary` after that directory in the report command.
The candidates use mixed SIMD and GP decoding on V8, and SIMD dot
products on JavaScriptCore. The encoder candidates compare
code-point packing, the GP entry probe, and a masked halfword
dot product that combines the two surrogate payloads. The compiler
recognizes the last pattern in ordinary SIMD source when
`AS_SIMD_HALFWORD_FIELDS=1`. Both masked fields must fit in signed
positive halfword lanes, and a bitwise merge can use the dot product
only when the shifted fields do not overlap.

The decoder gate sweep isolates UTF-8 → UTF-16 and adds three fixtures
with supplementary runs after ASCII or BMP text. Build with
`AS_SIMD_UTF_NATIVE_CANDIDATES=gates` and use `--decoder-gates`
for checks, captures, and reporting. The default continuation-mask
gate enters at later runs. With `AS_SIMD_UTF_SUPPLEMENTARY=dot`
or `hybrid-dot`, set `AS_SIMD_UTF_SUPPLEMENTARY_GATE=entry` for
a GP probe at the start of the input, or `probe` to test the first
eight bytes of each non-ASCII window before gathering its mask.
The latter follows the decoder’s original malformed-byte check.
The SIMD helper still validates the whole window before it writes.

For the same sweep on Wago, pass `--wago` to the build, set
`UTF_BENCH_NATIVE_BATCH=decode` and `UTF_BENCH_LATE_RUNS=1`,
and pass the modules `stock default-wago gate-mask-wago gate-entry-wago
gate-probe-wago` to the runner. The Wago report takes
`--decoder-gates` and uses the paired JavaScript capture to verify
the exact input bytes.

For Wago, build the [UTF stream runner](corpora/utf-as/threshold#reproduce)
against the pinned Wago revision and use the same fixtures.

```sh
sh corpora/utf-as/native-simdutf/build.sh --wago
export UTF_BENCH_NATIVE_BATCH=1
export UTF_BENCH_WIKIPEDIA="${UTF_AS_DIR:-../utf-as}/assembly/__benches__/fixtures/simdutf"
out=build/utf-as-v-simdutf/wago-arm64
mkdir -p "$out"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Wago UTF supplementary' -- sh -ec '
  for order in check forward reverse; do
    "$1" build/utf-as-v-simdutf "${JSON_PAYLOADS:-../json-as/assembly/__benches__/payloads}" \
      "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      stock default-wago supplementary-1-wago supplementary-entry-wago supplementary-fields-wago \
      > "$2/wago-$order.jsonl"
  done
' sh "$WAGO_RUNNER" "$out"
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" corpora/utf-as/native-simdutf/results/current-arm64
```

In the Wago receipts, `default-wago` identifies the control with
both supplementary optimizations disabled. The `supplementary-1-wago`
module represents the ARM64 profile before the paired-window decoder.

### Reproduce the packed SWAR run

```sh
npm run build:transform
AS_SIMD_UTF_NATIVE_CANDIDATES=scalar sh corpora/utf-as/native-simdutf/build.sh
AS_SIMD_UTF_NATIVE_CANDIDATES=scalar sh corpora/utf-as/native-simdutf/build.sh --wago
node corpora/utf-as/native-simdutf/check-swar-transcode.mjs
export UTF_BENCH_NATIVE_BATCH=1 UTF_BENCH_LATE_RUNS=1
export UTF_BENCH_WIKIPEDIA="${UTF_AS_DIR:-../utf-as}/assembly/__benches__/fixtures/simdutf"
out=build/utf-as-v-simdutf/scalar-arm64
mkdir -p "$out"
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: packed SWAR UTF' -- sh -ec '
  for order in forward reverse; do
    node corpora/utf-as/native-simdutf/compare.mjs "$order" --scalar-transcode > "$1/v8-$order.jsonl"
    bun corpora/utf-as/native-simdutf/compare.mjs "$order" --scalar-transcode > "$1/jsc-$order.jsonl"
    "$2" build/utf-as-v-simdutf "${JSON_PAYLOADS:-../json-as/assembly/__benches__/payloads}" \
      "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 stock scalar-control-wago scalar-packed-wago \
      > "$1/wago-$order.jsonl"
  done
' sh "$out" "$WAGO_RUNNER"
node corpora/utf-as/native-simdutf/report.mjs "$out" --scalar-transcode
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --scalar-transcode
```

For an existing utf-as build with Wasm SIMD disabled, set
`AS_SIMD_UTF_SWAR_TRANSCODE=1` and compile at `-O3` with the
as-simd transform. The transform checks the upstream source
before adding the packed loops.

### Three-byte BMP runs without Wasm SIMD

`AS_SIMD_UTF_SWAR_TRANSCODE=bmp` compiles ordinary utf-as source into
a SIMD-free transcode path for consecutive three-byte BMP characters.
Decoding checks four UTF-8 triplets and writes four UTF-16 units in a
single 64-bit store. Encoding checks eight UTF-16 units and writes
their triplets as three 64-bit stores. The fast paths check the
remaining input and maximum output spans before batching. Overlapping buffers,
malformed characters, and incomplete groups continue through utf-as's
original paths.

Dense three-byte BMP throughput on M4 Max, measured in MiB/s of input:

| Direction | Runtime | SWAR control | Packed BMP | Stock SIMD | Packed BMP vs control |
| --- | --- | ---: | ---: | ---: | ---: |
| UTF-8 → UTF-16 | V8 | 1,920 | 4,422 | 5,890 | 2.30× |
| UTF-8 → UTF-16 | JavaScriptCore | 2,388 | 3,915 | 7,937 | 1.64× |
| UTF-8 → UTF-16 | Wago | 974 | 3,107 | 4,251 | 3.19× |
| UTF-16 → UTF-8 | V8 | 1,917 | 3,734 | 4,453 | 1.95× |
| UTF-16 → UTF-8 | JavaScriptCore | 1,820 | 4,241 | 4,978 | 2.33× |
| UTF-16 → UTF-8 | Wago | 948 | 2,679 | 2,830 | 2.83× |

On Chinese HTML, decoding gained 8.3% on V8 and 3.1% on Wago and
was within 1.1% of the control on JavaScriptCore. Encoding lost
11–15% on that document. The tighter encoder probe reduced the
supplementary-input slowdown from 51% to 24% on V8 and from 55%
to 27% on JavaScriptCore across the two captures. Both used AC
power with a VM and background indexing. The schedule remains opt-in.
[Initial samples and complete gated capture](corpora/utf-as/native-simdutf/results/swar-bmp-arm64).
The initial Wago receipts contain decoding only. The gated archive
covers both directions on all three runtimes.

Prepare the pinned fixtures and native addon with the
[default-profile build](#reproduce-the-default-profiles) before running
the three-byte comparison.

```sh
npm run build:transform
export UTF_WASM_DIR=build/utf-swar-bmp
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --swar-bmp
node corpora/utf-as/native-simdutf/check-swar-transcode.mjs --bmp
sh corpora/json-as/digit-runs/build-wago.sh "$UTF_WASM_DIR/wago" corpora/utf-as/threshold/wago.go
out="$UTF_WASM_DIR/results"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: three-byte UTF SWAR' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$UTF_WASM_DIR/wago/wago" --swar-bmp
node corpora/utf-as/native-simdutf/report.mjs "$out" --swar-bmp
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --swar-bmp
```

### BMP prefix dispatch without Wasm SIMD

The prefix schedule tries a validating packed run at entry, then passes
the suffix to the ordinary transcoder. The ordinary loops have no BMP
probes. The encoder places pairs of UTF-16 values in 24-bit fields so
the resulting UTF-8 triplets are adjacent. The decoder uses the same
four-triplet conversion as the in-loop schedule.

The ARM64 Wago profile now selects the prefix schedule for SIMD-free
`-O3` builds of the pinned utf-as source. Other profiles can select
it with `AS_SIMD_UTF_SWAR_TRANSCODE=bmp-entry`. Set the variable to
`0` to isolate the previous SWAR path.

On the dense three-byte BMP fixture, the portable prefix schedule
measured these rates in MiB/s on M4 Max:

| Runtime | Decode, SWAR control | Decode, prefix | Encode, SWAR control | Encode, prefix | Encode, stock SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,892 | 4,412 | 1,913 | 4,515 | 4,443 |
| JavaScriptCore | 2,342 | 3,958 | 1,892 | 4,792 | 5,039 |
| Wago | 1,019 | 3,130 | 941 | 3,687 | 2,796 |

On Chinese HTML, portable encoding returned to within 3.4% of the SWAR
control on all three runtimes. JavaScriptCore decoded that document at
0.92× the control, so the JS profiles keep the prefix schedule opt-in.
The in-loop mode still handles BMP runs after an ASCII heading more
aggressively than the prefix mode.

An independent run of the ARM64 Wago deployment binaries verified the
default choice. Dense BMP decoding reached 3,124 MiB/s against 1,004
for the old SWAR path. Encoding reached 3,737 MiB/s against 961 for old
SWAR and 2,831 for stock SIMD. Across the ten other fixtures, the
geometric mean was 1.006× old SWAR for decoding and 1.032× for encoding.
The default build reproduced the measured binary byte for byte.
[Portable and tuned captures](corpora/utf-as/native-simdutf/results/swar-bmp-entry-arm64).

```sh
export UTF_WASM_DIR=build/utf-swar-bmp-entry
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --swar-bmp-entry
node corpora/utf-as/native-simdutf/check-swar-transcode.mjs --bmp-entry
sh corpora/json-as/digit-runs/build-wago.sh "$UTF_WASM_DIR/wago" corpora/utf-as/threshold/wago.go
out="$UTF_WASM_DIR/results"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: BMP prefix dispatch' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$UTF_WASM_DIR/wago/wago" --swar-bmp-entry
node corpora/utf-as/native-simdutf/report.mjs "$out" --swar-bmp-entry
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --swar-bmp-entry
```

Reproduce the tuned Wago run using the portable capture for the fixture
hashes. The tuned build uses `AS_SIMD_TARGET=arm64` and
`AS_SIMD_ENGINE=wago` with no UTF-specific override for the candidate.

```sh
tuned="$UTF_WASM_DIR/tuned"
UTF_WASM_DIR="$tuned" node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --swar-bmp-entry --tuned-wago
export UTF_BENCH_NATIVE_BATCH=scalar-bmp-entry UTF_BENCH_LATE_RUNS=1
export UTF_BENCH_WIKIPEDIA="${UTF_AS_DIR:-../utf-as}/assembly/__benches__/fixtures/simdutf"
python3 ~/benchmark-lock.py --wait --planned-minutes 1 --owner 'as-simd: tuned Wago BMP prefix' -- sh -ec '
  for order in forward reverse; do
    "$1" "$2" "${JSON_PAYLOADS:-../json-as/assembly/__benches__/payloads}" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 stock scalar-control scalar-bmp-entry > "$2/wago-$order.jsonl"
  done
' sh "$UTF_WASM_DIR/wago/wago" "$tuned"
UTF_WASM_DIR="$tuned" node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$tuned" "$out" --swar-bmp-entry --tuned-wago
```

### Dense BMP after an ASCII heading

The experimental `AS_SIMD_UTF_SWAR_TRANSCODE=bmp-heading` encoder samples
the middle of a long input after checking that the source and destination
spans are bounded and disjoint. If the first four units are ASCII and the
sample consists of three-byte BMP characters, it packs eight ASCII units
per store, then starts the dense BMP loop at the first non-ASCII unit.
The ordinary encoder handles the remainder.

UTF-16 → UTF-8 throughput in MiB/s on an Apple M4 Max. The short heading
is nine ASCII units. The Wago rows use the tuned ARM64 builds.

| Runtime | Fixture | Stock SIMD | Old SWAR | BMP entry | BMP heading |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Long heading | 5,937 | 2,513 | 2,516 | 5,493 |
| V8 | Short heading | 4,459 | 1,930 | 1,926 | 4,453 |
| JavaScriptCore | Long heading | 6,649 | 2,470 | 2,482 | 6,190 |
| JavaScriptCore | Short heading | 4,999 | 1,850 | 1,845 | 5,102 |
| Wago | Long heading | 3,714 | 1,260 | 1,432 | 4,189 |
| Wago | Short heading | 2,768 | 939 | 1,075 | 3,346 |

The heading path remains opt-in. The tuned Wago run gained 2.93× and
3.11× over the current BMP entry path on the two heading fixtures.
Pure BMP encoding fell from 3,463 to 3,127 MiB/s. The two heading
fixtures also recorded 9–13% lower decode throughput despite sharing
the decoder source. The host was on AC power with background VM and
compiler activity. Both timed orders and host snapshots are in the
[portable and tuned captures](corpora/utf-as/native-simdutf/results/swar-bmp-heading-arm64).

The exact-output checks cover all three-byte BMP code points, heading
lengths that cross packed word boundaries, malformed tails, overlapping
buffers, and page edges. V8 and JavaScriptCore checked all 12 fixtures
against native simdutf. The same portable and tuned Wago modules matched
Go in both directions.

After building the native simdutf addon as above, reproduce both capture
profiles in one shared-lock batch.

```sh
export UTF_WASM_DIR=build/utf-swar-bmp-heading
tuned="$UTF_WASM_DIR/tuned"
out="$UTF_WASM_DIR/results"
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --swar-bmp-heading
node corpora/utf-as/native-simdutf/check-swar-transcode.mjs --bmp-heading
UTF_WASM_DIR="$tuned" node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --swar-bmp-heading --tuned-wago
sh corpora/json-as/digit-runs/build-wago.sh "$UTF_WASM_DIR/wago" corpora/utf-as/threshold/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: BMP heading' -- sh -ec '
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$1" "$UTF_WASM_DIR/wago/wago" --swar-bmp-heading
  export UTF_BENCH_NATIVE_BATCH=scalar-bmp-heading UTF_BENCH_LATE_RUNS=1
  export UTF_BENCH_WIKIPEDIA="${UTF_AS_DIR:-../utf-as}/assembly/__benches__/fixtures/simdutf"
  for order in forward reverse; do
    node --input-type=module -e '"'"'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))'"'"' > "$2/wago-$order-host.json"
    "$UTF_WASM_DIR/wago/wago" "$2" "${JSON_PAYLOADS:-../json-as/assembly/__benches__/payloads}" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 stock scalar-control scalar-bmp-entry scalar-bmp-heading > "$2/wago-$order.jsonl"
  done
' sh "$out" "$tuned"
node corpora/utf-as/native-simdutf/report.mjs "$out" --swar-bmp-heading
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --swar-bmp-heading
UTF_WASM_DIR="$tuned" node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$tuned" "$out" --swar-bmp-heading --tuned-wago
```

## Earlier ARM64 tuning runs

Optimized `utf-as` beat native simdutf on **supplementary-only UTF-8 decoding** and **ASCII UTF-16 encoding** on M4 Max. Native simdutf's valid-input API led on the mixed-width documents and on encoding supplementary characters.

- **Supplementary UTF-8 → UTF-16** reached **1.72× on V8** and **2.58× on JavaScriptCore** versus native simdutf's valid-input API. Against stock `utf-as`, the same builds reached **3.17×** and **3.81×**.
- **ASCII UTF-16 → UTF-8** reached **1.80× on V8** and **1.69× on JavaScriptCore** versus native simdutf's valid-input API. Canada JSON encoding also led by **18%** and **22%** respectively.
- Native simdutf's valid-input API was **2.66–3.47×** as fast on supplementary UTF-16 encoding. It also led on Twitter JSON and Chinese HTML in both directions.

## Full results

Rates are MiB/s of input. Each engine is compared with native simdutf in the same process.

### UTF-8 → UTF-16

| Input | Engine | Stock utf-as | Optimized utf-as | simdutf validated | simdutf valid input |
| --- | --- | ---: | ---: | ---: | ---: |
| ASCII | V8 | 46,216 | 45,885 | 26,131 | 39,047 |
| ASCII | JavaScriptCore | 45,216 | 45,320 | 25,875 | 38,366 |
| Supplementary | V8 | 3,636 | 11,528 | 3,745 | 6,698 |
| Supplementary | JavaScriptCore | 4,107 | 15,638 | 3,572 | 6,053 |
| Canada JSON | V8 | 29,229 | 29,546 | 25,258 | 38,157 |
| Canada JSON | JavaScriptCore | 28,439 | 28,690 | 23,955 | 35,497 |
| Twitter JSON | V8 | 10,545 | 10,769 | 10,850 | 13,968 |
| Twitter JSON | JavaScriptCore | 10,184 | 11,040 | 10,342 | 13,718 |
| Chinese HTML | V8 | 6,143 | 5,871 | 6,586 | 7,237 |
| Chinese HTML | JavaScriptCore | 5,684 | 6,348 | 6,649 | 7,282 |

### UTF-16 → UTF-8

| Input | Engine | Stock utf-as | Optimized utf-as | simdutf validated | simdutf valid input |
| --- | --- | ---: | ---: | ---: | ---: |
| ASCII | V8 | 39,769 | 106,135 | 58,941 | 58,852 |
| ASCII | JavaScriptCore | 45,395 | 98,371 | 57,736 | 58,116 |
| Supplementary | V8 | 1,144 | 1,096 | 3,774 | 3,807 |
| Supplementary | JavaScriptCore | 1,471 | 1,410 | 3,706 | 3,748 |
| Canada JSON | V8 | 39,517 | 69,829 | 58,906 | 59,070 |
| Canada JSON | JavaScriptCore | 44,102 | 70,761 | 57,833 | 58,088 |
| Twitter JSON | V8 | 21,117 | 22,145 | 31,451 | 31,197 |
| Twitter JSON | JavaScriptCore | 23,107 | 23,213 | 31,211 | 31,370 |
| Chinese HTML | V8 | 20,086 | 22,420 | 29,664 | 28,858 |
| Chinese HTML | JavaScriptCore | 23,759 | 23,404 | 29,423 | 29,464 |

## Method

- Apple M4 Max on AC power, with background VM and desktop activity recorded in the samples. Node 26.4.0 ran V8 and Bun 1.4.0 ran JavaScriptCore.
- [Native simdutf v9.5.1](https://github.com/simdutf/simdutf/releases/tag/v9.5.1) was built with Apple Clang at `-O3` and selected its `arm64` backend. The two columns use its [validating and valid-input conversion APIs](https://github.com/simdutf/simdutf#conversion).
- [utf-as v0.4.0](https://github.com/JairusSW/utf-as/commit/ed2a0b277ac90850c644b6d5f99c4f6c139a0345) was built from the same source with AssemblyScript 0.28.20, `--enable simd -O3`, and either the stock build or the ARM64 `as-simd` profile at `ea434751`. These are the caller-provided-buffer kernels. Allocation, copying the input into Wasm, and sizing calls are outside the timing.
- All inputs are valid UTF. The synthetic ASCII and supplementary fixtures each have 20 KiB of UTF-8 input. Canada and Twitter use the json-as payloads and Chinese HTML comes from the utf-as corpus. Each variant had to produce the expected length and exact bytes.
- Each process warmed up the implementations before recording nine rounds. The runner rotated the implementations and repeated the run in reverse order. Rates use the geometric mean of the two median elapsed times. The native and Wasm kernels each run a batch after one host call.

## Reproduce

[Source harness](corpora/utf-as/native-simdutf) · [Raw samples](corpora/utf-as/native-simdutf/results)

```sh
sh corpora/utf-as/native-simdutf/build.sh
node corpora/utf-as/native-simdutf/compare.mjs check
bun corpora/utf-as/native-simdutf/compare.mjs check

python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: utf-as vs native simdutf' -- sh -ec '
  out=build/utf-as-v-simdutf
  node corpora/utf-as/native-simdutf/compare.mjs forward > "$out/v8-forward.jsonl"
  bun corpora/utf-as/native-simdutf/compare.mjs forward > "$out/jsc-forward.jsonl"
  bun corpora/utf-as/native-simdutf/compare.mjs reverse > "$out/jsc-reverse.jsonl"
  node corpora/utf-as/native-simdutf/compare.mjs reverse > "$out/v8-reverse.jsonl"
'
node corpora/utf-as/native-simdutf/report.mjs build/utf-as-v-simdutf
```

The same report command accepts `corpora/utf-as/native-simdutf/results` to replay this ARM64 tuning run. Set `UTF_AS_DIR`, `JSON_PAYLOADS`, or `NODE_INCLUDE_DIR` when your source tree or Node headers live elsewhere.

## Supplementary encoder follow-up

The new fast path reads two vectors, validates eight surrogate pairs together, and packs their UTF-8 bytes with two exact-width stores. Both schedules passed a differential test over all 1,048,576 supplementary code points, mixed text, malformed input, overlapping buffers, and memory boundaries.

| Engine | Stock utf-as | Previous as-simd | SIMD code points | SIMD direct | simdutf valid input |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,160 | 1,130 | 9,007 | 8,642 | 3,808 |
| JavaScriptCore | 1,505 | 1,439 | 11,848 | 12,446 | 3,820 |

Rates are MiB/s of UTF-16 input from a separate M4 Max batch with the same fixtures and method. The code-point schedule beat stock utf-as by **7.77× on V8** and **7.87× on JavaScriptCore**, and native simdutf by **2.37×** and **3.10×**. The direct schedule hit **3.26×** versus native simdutf on JavaScriptCore.

The ARM64 JavaScriptCore `-O3` profile selects code-point packing by default. Across the other JavaScriptCore fixtures it ranged from **0.4% slower to 4.4% faster** than the previous profile. The V8 code-point schedule remains opt-in because Twitter JSON and Chinese HTML were **6.5%** and **8.5%** slower. The host was on AC power with background VM activity during the batch.

Set `AS_SIMD_UTF_ENCODE_SUPPLEMENTARY` to `0`, `1`, or `direct` to select the previous path, code-point packing, or direct packing. The following commands check the paths and replay the [archived encoder samples](corpora/utf-as/native-simdutf/results/encode).

```sh
npm run build:transform
node corpora/utf-as/native-simdutf/check-encode.mjs
node corpora/utf-as/native-simdutf/report.mjs corpora/utf-as/native-simdutf/results/encode --encode
```

To make a fresh capture, rerun the build and capture commands above with `--encode` appended to each invocation of `compare.mjs` and `report.mjs`.

### GP word test at entry

The opt-in `entry` schedule uses one GP word test at function entry and batches a leading supplementary run. The original encoder handles the rest of the input.

| Engine | Previous profile | GP probe + SIMD | simdutf valid input | GP probe vs simdutf |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1,116 | 9,040 | 3,834 | 2.36× |
| JavaScriptCore | 1,471 | 12,024 | 3,856 | 3.12× |

Rates are MiB/s of supplementary UTF-16 input from a separate M4 Max batch on AC power with background VM activity. Against the previous V8 profile, this schedule improved the supplementary fixture by **8.10×**. Twitter JSON and Chinese HTML were **1.5%** and **2.6%** slower in that paired batch. On JavaScriptCore, the existing default also accelerates runs that start later in the input.

Use `--encode-entry` in place of `--encode` to include this schedule in a new capture or replay the [entry-probe samples](corpora/utf-as/native-simdutf/results/encode-entry).

### Out-of-line supplementary entry

`AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=entry-split` keeps the leading-run
batch loop in a separate function. The caller tests one GP word.
The helper checks both spans, packs complete valid batches, and
returns the number of UTF-16 units consumed. `entry-mixed` uses
SIMD for four pairs and packed GP multiplication for the other four.
The original encoder resumes at the returned position.

The M4 Max rates below are MiB/s of supplementary UTF-16 input.

| Engine | Stock utf-as | Existing as-simd | Inline entry | Split entry | Mixed split entry | Native simdutf |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 1,179 | 1,240 | 9,202 | 9,154 | 11,329 | 3,872 |
| JavaScriptCore | 1,529 | 12,050 | 12,133 | 12,032 | 17,176 | 3,863 |
| Wago | 864 | 8,955 | 9,291 | 9,304 | 7,886 | |

Both split schedules remain opt-in. The mixed schedule reached
2.93× native simdutf on V8 and 4.45× on JavaScriptCore. On V8 it
lost 6% on Twitter JSON and 11% on Chinese HTML against the
existing profile. JavaScriptCore and Wago lost throughput on runs
after ASCII or BMP headings because the entry-only schedule uses the
ordinary encoder for late runs. The exhaustive check verified every
supplementary code point, including both positions in the GP words,
and compared malformed input, overlap, and memory traps.

Build with `AS_SIMD_UTF_NATIVE_CANDIDATES=encode-entry-split` and
measure with `--encode-entry-split` in the native harness. For Wago
use `UTF_BENCH_NATIVE_BATCH=encode-hybrid` and select
`stock leading-default-wago leading-entry-wago leading-entry-split-wago leading-entry-mixed-wago`.
The Wago reporter takes the same `--encode-entry-split` flag. This
capture used as-simd `9eccb4dc` on AC with background VM activity.
[Samples and per-input rates](corpora/utf-as/native-simdutf/results/encode-entry-split).

### Separate dispatch for ARM64 V8

The previous `-O3` ARM64 V8 profile probes the first two surrogate pairs
in GP registers before calling the mixed SIMD/GP leading-run encoder.
The ordinary encoder has its own function and starts with the same
cursor initialization as the previous profile. The batch ends on a
complete surrogate pair, so the ordinary encoder can finish the
remaining suffix. Set `AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=0` to select
the profile before the entry probe.

| Input | Stock utf-as | Previous V8 profile | Wrapped entry | Native simdutf |
| --- | ---: | ---: | ---: | ---: |
| ASCII | 40,752 | 107,743 | 107,457 | 59,506 |
| Supplementary | 1,172 | 1,236 | 11,089 | 3,844 |
| Canada JSON | 38,854 | 68,158 | 69,797 | 58,406 |
| Twitter JSON | 21,083 | 24,454 | 24,061 | 32,159 |
| Chinese HTML | 20,657 | 24,318 | 24,341 | 29,560 |

The rates are MiB/s of UTF-16 input on M4 Max. The wrapper reached
8.98× the previous V8 profile on supplementary input. The three
fixtures with later surrogate runs gained 2–4% against the previous
V8 profile. The fast path is for leading runs. JavaScriptCore and Wago
retain their loop dispatch for late runs. The capture ran on AC with
background desktop and VM activity.

Build with `AS_SIMD_UTF_NATIVE_CANDIDATES=encode-entry-wrap` and use
`--encode-entry-wrap` in the native harness and reporters. The
published ARM64 V8 default for this capture matched the measured
explicit `entry-wrap` module byte for byte. For Wago use
`UTF_BENCH_NATIVE_BATCH=encode-hybrid` and select
`stock leading-default-wago leading-entry-mixed-wago leading-entry-wrap-wago`.
[Samples and per-input rates](corpora/utf-as/native-simdutf/results/encode-entry-wrap).

### Resuming packed surrogate runs inside the encoder

`AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=entry-resume` reuses the mixed
SIMD/GP helper when the original encoder reaches a window filled
with surrogates. The helper validates both halves of every batch
before writing and checks the remaining spans for bounds and overlap.
`entry-resume-call` moves the entire surrogate branch out of line,
including the original scalar path for isolated pairs and malformed
input. It returns the input and output cursor advances together.

The first comparison on M4 Max measured these V8 rates in MiB/s of
UTF-16 input.

| Input | Shipping as-simd | Reentry | Native simdutf |
| --- | ---: | ---: | ---: |
| After an ASCII heading | 1,541 | 13,331 | 4,576 |
| After a BMP heading | 1,308 | 10,426 | 3,872 |
| Repeated runs | 2,247 | 15,933 | 6,302 |

Reentry lost about 8–9% on V8 Twitter JSON and Chinese HTML.
JavaScriptCore gained 14–42% on the three late-run fixtures and lost
about 11% on those two documents. Wago's reentry build was slower
than its shipping profile. The second comparison found similar
late-run throughput for the outlined branch and did not recover
V8's document throughput. Both schedules stay opt-in.

The differential check covers every supplementary code point, the
two GP word positions, changes in run length, malformed input,
overlap, and memory boundaries. The timing captures used AC power
with background VM activity.

Set `AS_SIMD_UTF_NATIVE_CANDIDATES=encode-entry-resume` or
`encode-entry-resume-call` for the build and use the matching flag
with `compare.mjs` and both reporters. For Wago use
`UTF_BENCH_NATIVE_BATCH=encode-hybrid`. The first comparison uses
`stock leading-default-wago leading-entry-wrap-wago leading-entry-resume-wago`.
The second uses
`stock leading-default-wago leading-entry-resume-wago leading-entry-resume-call-wago`.
[Reentry samples](corpora/utf-as/native-simdutf/results/encode-entry-resume),
[outlined branch samples](corpora/utf-as/native-simdutf/results/encode-entry-resume-call).

### Sampling for late surrogate runs

The ARM64 V8 `-O3` profile now samples the middle and end of UTF-16
spans of at least 1,024 code units. A sample of four consecutive pairs
selects a separate encoder that resumes packed SIMD/GP runs at existing
surrogate checkpoints. A sample can start on either unit of the pair.
The selector first proves the entire input span is readable. Each
packed run still checks its own bounds, overlap, and surrogate order.

The M4 Max rates are MiB/s of UTF-16 input. The previous profile uses
the same leading-run encoder and only accelerates runs at entry.

| Input | Previous V8 profile | Sampled V8 default | Native simdutf |
| --- | ---: | ---: | ---: |
| After an ASCII heading | 1,539 | 13,541 | 4,565 |
| After a BMP heading | 1,338 | 10,781 | 3,972 |
| Repeated runs | 2,244 | 15,883 | 6,270 |
| Supplementary only | 10,970 | 10,952 | 3,780 |
| ASCII | 104,481 | 105,271 | 58,751 |
| Canada JSON | 71,081 | 70,072 | 59,643 |
| Twitter JSON | 24,421 | 24,066 | 31,525 |
| Chinese HTML | 22,804 | 23,189 | 28,709 |

The two probes can miss a run that lies between the sampled windows.
The duplicate loop adds 2,932 bytes to this V8 benchmark module.
JavaScriptCore improved 43% on the ASCII-heading fixture and lost
10% on Chinese HTML. Wago's sampled variant was slower than its
existing default across all eight inputs. Both keep their previous
profiles. The capture ran on AC with background VM and desktop activity.

Set `AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=entry-wrap` to restore the
previous V8 profile. Rebuild the comparison with
`AS_SIMD_UTF_NATIVE_CANDIDATES=encode-entry-sampled` and use
`--encode-entry-sampled` with the native harness and both reporters.
The build checks that the ARM64 V8 default matches the measured
explicit sampled module byte for byte. For Wago use
`UTF_BENCH_NATIVE_BATCH=encode-hybrid` with
`stock leading-default-wago leading-entry-resume-wago leading-entry-sampled-wago`.
[Samples and per-input rates](corpora/utf-as/native-simdutf/results/encode-entry-sampled).

### Sampled supplementary encoder on AMD64

On Ryzen 5950X, the sampled encoder reached 5,907 MiB/s on V8 with
mixed SIMD and GP packing, 7,298 on JavaScriptCore with vector packing,
and 6,994 on Wago with vector packing. Those are 6.64×, 6.87×, and
14.09× their respective previous as-simd encoders on dense supplementary
input. This capture uses UTF-16LE input bytes for throughput and compares
installed utf-as builds. See the document results, dispatch choices, and
replay commands in the [AMD64 encoder comparison](corpora/utf-as/widen-loads/README.md#sampled-utf-16-encoding-on-amd64).

### Hybrid supplementary encoder

`AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=hybrid` packs four surrogate pairs with
SIMD and the next four with two 64-bit integer words. Both halves pass
the surrogate-tag check before writing. An overlapping span, an input
too short for the group, or a non-surrogate lane falls back to the
ordinary guarded encoder. The experiment uses the same loop entry and
span as `direct`, so it can isolate the effect of the mixed packing.

`hybrid-mul` replaces part of the integer shift-and-mask sequence with
two independent multiplications per word. Each multiply by `1 + 2^14`
duplicates a payload wider apart than its bit width. Fixed masks retain
only the intended UTF-8 fields. The two integer packs together emit
28 `i64` arithmetic and bitwise instructions, down from 32 in `hybrid`.
This is a code generation count. The timing comparison includes both.

`check-encode.mjs` verifies the mixed loads and stores in generated Wasm
and compares all supplementary code points in both positions within an
integer word. It also checks malformed input, mixed
runs, overlaps, and memory boundaries. The native comparison includes
the homogeneous supplementary fixture and runs after ASCII, after BMP,
and at repeated boundaries.

```sh
npm run build:transform
node corpora/utf-as/native-simdutf/check-encode.mjs
export AS_SIMD_UTF_NATIVE_CANDIDATES=encode-hybrid
sh corpora/utf-as/native-simdutf/build.sh
sh corpora/utf-as/native-simdutf/build.sh --wago
sh corpora/json-as/digit-runs/build-wago.sh build/utf-hybrid-wago corpora/utf-as/threshold/wago.go

python3 ~/benchmark-lock.py --wait --owner 'as-simd: hybrid supplementary encoder' -- sh -eu -c '
  out=build/utf-as-v-simdutf/hybrid-encode
  mkdir -p "$out"
  export UTF_BENCH_NATIVE_BATCH=encode-hybrid
  export UTF_BENCH_WIKIPEDIA="${UTF_AS_DIR:-../utf-as}/assembly/__benches__/fixtures/simdutf"
  for order in forward reverse; do
    node corpora/utf-as/native-simdutf/compare.mjs "$order" --encode-hybrid > "$out/v8-$order.jsonl"
    bun corpora/utf-as/native-simdutf/compare.mjs "$order" --encode-hybrid > "$out/jsc-$order.jsonl"
    build/utf-hybrid-wago/wago build/utf-as-v-simdutf "${JSON_PAYLOADS:-../json-as/assembly/__benches__/payloads}" \
      "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      stock optimized-wago encode-1-wago encode-direct-wago encode-hybrid-wago encode-hybrid-mul-wago \
      > "$out/wago-$order.jsonl"
  done
'
node corpora/utf-as/native-simdutf/report.mjs build/utf-as-v-simdutf/hybrid-encode --encode-hybrid
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 build/utf-as-v-simdutf/hybrid-encode \
  build/utf-as-v-simdutf/hybrid-encode --encode-hybrid
```

### UTF-16 runs of two-byte characters

The encoder can write a run of U+0080 through U+07FF directly. Two
SIMD vectors produce 32 UTF-8 bytes, with the same eight padding bytes
that the ordinary table loop leaves behind. The loop checks the live
packing row before using its fixed layout. It keeps the stock code for
overlapping buffers, destinations that may write the table, and spans
that may trap.

`AS_SIMD_UTF_ENCODE_TWO_BYTES=entry` checks for the run at encoder
entry. `resume` can find it after the ASCII handoff or in the middle
of a document. `fields` simplifies the packing arithmetic when a
vector contains only ASCII and two-byte characters, using the original
table entries and stores. `compact` handles the same short alphabet
with one shuffle and an 8 KiB packing table. It checks the live short
rows and the destination range before using the shortcut.

The tests cover every two-byte code unit,
all 256 ASCII/two-byte lane patterns, table edits, overlaps, malformed
UTF-16, and page boundaries.

On Apple M4 Max, the run shortcut roughly tripled throughput for
dense two-byte text. The table shows input MiB/s for selected fixtures.
The control uses the default as-simd profile and the simdutf column
uses the native valid-input entry point.

| Fixture and schedule | Runtime | Control | Schedule | simdutf |
| --- | --- | ---: | ---: | ---: |
| Two-byte text, `entry` | V8 | 5,476 | 16,172 (2.95×) | 15,508 |
| Two-byte text, `entry` | JavaScriptCore | 7,206 | 24,853 (3.45×) | 15,773 |
| Two-byte text, `entry` | Wago | 4,459 | 15,231 (3.42×) | |
| Two-byte after ASCII, `resume` | V8 | 6,567 | 19,064 (2.90×) | 17,671 |
| Two-byte after ASCII, `resume` | JavaScriptCore | 8,648 | 28,805 (3.33×) | 18,172 |
| Two-byte after ASCII, `resume` | Wago | 5,187 | 16,843 (3.25×) | |
| Russian HTML, `compact` | V8 | 10,904 | 11,074 (1.02×) | 16,871 |
| Russian HTML, `compact` | JavaScriptCore | 11,599 | 12,351 (1.06×) | 17,259 |
| Russian HTML, `compact` | Wago | 8,400 | 9,720 (1.16×) | |

The schedules are opt-in. On V8, `compact` slowed Twitter JSON by
12.5% and mixed BMP widths by 16.6%. The `resume` schedule slowed
Russian HTML by 11–22% across the three runtimes. The M4 Max ran on
AC power with background VM and system activity. The archive includes
both timing orders, all ten fixtures, and the host snapshots.
[Raw samples and summaries](corpora/utf-as/native-simdutf/results/encode-two-arm64.tar.gz).

Build the native addon as described above, then use the pinned utf-as
and Wago sources to reproduce the comparison.

```sh
npm run build:transform
root=build/utf-as-v-simdutf
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --two
node corpora/utf-as/native-simdutf/check-two.mjs
sh corpora/json-as/digit-runs/build-wago.sh "$root/two-wago" corpora/utf-as/threshold/wago.go
out="$root/two-results"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: two-byte UTF-16 encoding' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$root/two-wago/wago" --encode-two
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-two
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-two
```

`AS_SIMD_UTF_ENCODE_TWO_BYTES=prefix` puts the leading run in a
separate entry wrapper. It hands the remaining input to the existing
encoder, including the usual surrogate dispatch. The wrapper uses
the same live row, bounds, overlap, and padding checks as `entry`.
The fixture compares the complete destination page after a handoff
at different offsets, including when the suffix starts with an
unpaired surrogate.

On M4 Max, the prefix wrapper matched the inline entry shortcut within
1% on dense two-byte input in V8 and JavaScriptCore, and ran 8.5% slower
in Wago. It sped up dense two-byte text by 2.92–3.44× against the
default transform. It starts only at encoder entry, so throughput
after an ASCII prefix stayed near the default. The table gives input
MiB/s for dense two-byte text from paired process orders.

| Runtime | Stock utf-as | Default transform | Inline entry | Prefix wrapper | simdutf valid input |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 4,590 | 5,549 | 16,276 | 16,185 | 15,576 |
| JavaScriptCore | 4,988 | 7,254 | 25,091 | 24,968 | 15,856 |
| Wago | 2,718 | 4,542 | 15,328 | 14,024 | |

The wrapper stays opt-in. On Wago, it also ran 5.9% below the
default on Chinese HTML. The M4 was on AC with a VM and concurrent
desktop and build activity. The archive includes both process orders,
all ten fixtures, and host snapshots.
[Raw samples and summaries](corpora/utf-as/native-simdutf/results/encode-two-prefix-arm64.tar.gz).

`AS_SIMD_UTF_ENCODE_TWO_BYTES=prefix-mixed` uses the same entry wrapper
and processes each 16-unit group with eight units in SIMD and two
four-unit SWAR words. The word validator checks the upper bits and
uses a packed addition to check the lower bound. The addition cannot
carry between lanes for inputs below U+0800. The fixture places
boundary values and malformed code units in every SWAR lane.

```sh
export UTF_WASM_DIR=build/utf-two-prefix/arm64
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --two-prefix
node corpora/utf-as/native-simdutf/check-two.mjs --prefix
sh corpora/json-as/digit-runs/build-wago.sh "$UTF_WASM_DIR/wago-build" corpora/utf-as/threshold/wago.go
UTF_BENCH_NATIVE_BATCH=encode-two UTF_BENCH_WIKIPEDIA=../utf-as/assembly/__benches__/fixtures/simdutf \
  "$UTF_WASM_DIR/wago-build/wago" "$UTF_WASM_DIR" ../json-as/assembly/__benches__/payloads check \
  227dfd64ddb3760ae8547eb69a27da38c6cd8676 stock encode-two-control-wago encode-two-prefix-wago
```

The paired comparison includes the inline `entry` shortcut, the
prefix wrapper, the default profile, and stock utf-as on all three
runtimes. Build the native simdutf addon as described above before
collecting timings.

```sh
out=build/utf-two-prefix/results
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: ARM64 two-byte UTF prefix comparison' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$UTF_WASM_DIR/wago-build/wago" --encode-two-prefix
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-two-prefix
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-two-prefix
```

Use `--encode-two-mixed` with the same drivers to compare the two
wrapped profiles. It keeps stock utf-as and the default transform
in the run.

`AS_SIMD_UTF_DEFER_PADDING=1` moves the eight-byte padding store out of
either prefix loop. A full group writes over the preceding group's
padding. The wrapper writes the final padding once before calling the
ordinary encoder. The bounds, disjoint spans, and private memory checks
keep this write order unobservable within the prefix loop.

On ARM64 V8, the change cuts stores per 16 code units from three to two
in the SIMD loop and from four to three in the mixed loop. Both retain
the final padding store on exit.

The paired M4 Max capture gives these input MiB/s on dense two-byte text.
V8 favored mixing SIMD and GP work. JavaScriptCore and Wago favored the
all-SIMD prefix in this comparison. Deferring padding improved the Wago
SIMD prefix by 7.8% and the mixed prefix by 7.3%, with both process orders
agreeing on the direction of each change.

| Runtime | SIMD prefix | SIMD, deferred | Mixed prefix | Mixed, deferred |
| --- | ---: | ---: | ---: | ---: |
| V8 | 16,268 | 16,234 | 17,432 | 17,809 |
| JavaScriptCore | 24,868 | 24,783 | 23,592 | 24,164 |
| Wago | 13,989 | 15,085 | 11,372 | 12,207 |

The variants remain opt-in. For example, the Wago SIMD variant with
deferred padding ran 2.6% below the original SIMD prefix on Chinese HTML.
The M4 ran on AC with a background VM and desktop activity.
[Raw samples and summaries](corpora/utf-as/native-simdutf/results/encode-two-padding-arm64.tar.gz).

```sh
npm run build:transform
export UTF_WASM_DIR=build/utf-two-padding/arm64
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --two-padding
node corpora/utf-as/native-simdutf/check-two.mjs --padding
out="$UTF_WASM_DIR/results"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: ARM64 deferred UTF prefix padding' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" build/utf-as-v-simdutf/two-wago/wago --encode-two-padding
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-two-padding
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-two-padding
```

### Wider tiles for two-byte UTF-8

`AS_SIMD_UTF_TWO_BYTE_WIDTH=32` doubles the tile size of either wrapped
prefix when `AS_SIMD_UTF_DEFER_PADDING=1` is set. In the mixed variant,
two SIMD vectors check and encode 16 UTF-16 units and four GP words
check and encode the other 16. Each tile uses one combined rejection
branch. When any lane fails, the existing 16-unit loop finds the exit
and preserves the final padding bytes before calling the ordinary encoder.

The build verifies exact output and untouched destination bytes around the
tile cutoff, every two-byte code unit, malformed units at every tile position,
overlapping buffers, and live packing-table edits. The complete encoder
matches simdutf or Go across ten fixtures before timing.

Dense two-byte text rates are MiB/s of UTF-16 input on M4 Max. Both tile
sizes defer the padding store. Results combine both process orders, which
agreed on the direction of all six 16-versus-32 comparisons.

| Runtime | SIMD, 16 units | SIMD, 32 units | Mixed, 16 units | Mixed, 32 units | Stock utf-as | Native simdutf valid input |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 15,910 | 22,455 | 17,309 | 22,924 | 4,412 | 15,103 |
| JavaScriptCore | 24,117 | 25,031 | 23,621 | 30,213 | 4,861 | 15,212 |
| Wago | 14,746 | 23,446 | 11,379 | 13,529 | 2,570 | |

The 32-unit mixed tile gained 21% over the same-width SIMD tile on
JavaScriptCore and 2% on V8. Wago's all-SIMD tile gained 59% over its
16-unit predecessor. The wider schedules stay opt-in. For example, on
Chinese HTML the mixed JavaScriptCore prefix reached 20,819 MiB/s versus
24,968 for default as-simd. The capture ran on AC power with an active VM
and desktop activity. [Raw samples and verified summaries](corpora/utf-as/native-simdutf/results/encode-two-wide-arm64.tar.gz).

```sh
npm run build:transform
export UTF_WASM_DIR=build/utf-two-wide/arm64
node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --two-wide
node corpora/utf-as/native-simdutf/check-two.mjs --wide
sh corpora/json-as/digit-runs/build-wago.sh "$UTF_WASM_DIR/wago-build" corpora/utf-as/threshold/wago.go
out=build/utf-two-wide/results
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: ARM64 wider UTF-8 prefix tiles' -- \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$UTF_WASM_DIR/wago-build/wago" --encode-two-wide
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-two-wide
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-two-wide
```

### Probing inside the ordinary encoder

`AS_SIMD_UTF_TWO_BYTE_DISPATCH=inline` checks the first unit before the
ordinary vector loop and resumes its existing cursors after the packed
prefix. `inline-word` checks the first four units with one GP load. Both
use the 32-unit mixed path on V8 and JavaScriptCore and the 32-unit SIMD
path on Wago in this capture.

| Runtime | Fixture | Default as-simd | Wrapped prefix | Inline unit probe | Inline word probe |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Dense two-byte | 5,587 | 23,344 | 23,458 | 23,303 |
| JavaScriptCore | Dense two-byte | 7,254 | 30,868 | 30,245 | 30,942 |
| Wago | Dense two-byte | 4,431 | 24,037 | 23,963 | 24,048 |
| V8 | Mixed BMP widths | 5,585 | 5,571 | 5,016 | 5,003 |
| JavaScriptCore | Mixed BMP widths | 7,148 | 7,162 | 5,803 | 5,771 |
| Wago | Canada JSON | 46,519 | 46,507 | 34,912 | 34,859 |

Rates are UTF-16 input MiB/s on M4 Max. The inline probe preserved the
dense gain, but slowed several mixed-width fixtures even when the prefix
condition rejected the input. The wrapped candidate remains preferable
for experimenting with dense input. This experiment timed the raw SIMD
transcoder. [Raw samples and verified summaries](corpora/utf-as/native-simdutf/results/encode-two-inline-arm64.tar.gz).

For this comparison, use `--two-inline` with the build script, `--inline`
with the correctness check, and `--encode-two-inline` with the timing
script and both reporters in the preceding commands.

### Public UTF-8 encoder dispatch

The ARM64 V8 and Wago speed profiles now select the 32-unit prefix on the
SIMD branch of `UTF8.encodeUnsafe`. V8 uses mixed SIMD and GP tiles. Wago
uses all-SIMD tiles. The existing public dispatch still decides when to
use SIMD, SWAR, or scalar encoding. Direct calls to `utf16le_to_utf8`
continue through the existing raw encoder. `AS_SIMD_UTF_ENCODE_TWO_BYTES=0`
restores the previous public dispatch.

These rates measure the public entry point on M4 Max. They count input
MiB/s. Parentheses give the speedup against the previous as-simd public
encoder. JavaScriptCore is shown for comparison and keeps its previous
default because the candidate lost 9% on supplementary text and 5% on
mixed BMP widths.

| Fixture | V8 | JavaScriptCore candidate | Wago |
| --- | ---: | ---: | ---: |
| Dense two-byte | 23,201 (4.23×) | 30,414 (5.55×) | 23,573 (7.30×) |
| Twitter JSON | 23,391 (0.99×) | 26,298 (1.12×) | 16,754 (1.25×) |
| Chinese HTML | 20,103 (1.04×) | 21,480 (1.03×) | 13,496 (1.17×) |
| Russian HTML | 10,623 (1.08×) | 11,400 (1.02×) | 8,594 (1.21×) |

The dense fixture reached 5.07× stock utf-as and 1.50× native simdutf on
V8, and 8.85× stock utf-as on Wago. Both Wago process orders showed gains
on dense two-byte text, Twitter JSON, and Chinese HTML. The host ran on AC
power with VM and desktop activity.
[Raw samples and verified summaries](corpora/utf-as/native-simdutf/results/encode-two-public-arm64.tar.gz).

Use `--two-public` with the build script, `--public` with the correctness
check, and `--encode-two-public` with the timing script and both reporters
in the preceding commands. Use a fresh module directory for the public
entry build. The build compares the default modules byte-for-byte with
the measured profile.
