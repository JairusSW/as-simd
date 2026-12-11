# Grouping clean words in utf-as length scans

With SIMD disabled, utf-as counts eight UTF-8 bytes or four UTF-16 code
units per 64-bit word. The transform recognizes the bounded word loops
from the original AssemblyScript. On the clean path it ORs several words
and tests their shared mask. A grouped bounds check preserves the original
access order on any potentially trapping span. When a word needs individual
processing, the original loop handles it.

Set `AS_SIMD_SWAR_CLEAN_RUNS=4`, `8`, or `16` to select the number of
words and retry after another 256 input units. Use `entry8` to try once on
the first eligible clean word. The pass is opt-in. On Ryzen the eight-word
rule drops the mixed UTF-8 fixture from 19,562 to 7,798 MiB/s on V8 and
from 17,829 to 6,966 MiB/s on JavaScriptCore.

The `window8` and `window8k` schedules probe eight words together at
entry. After a failed probe they run the original word loop with a
256-byte or 1 KiB window, respectively. This keeps the retry check off
the clean-word and dirty-word paths. The transform requires a stable
loop limit and resumes probing only when the scalar loop exhausts its
temporary bound. Early exits still enter the original tail.

## Throughput

Rates are MiB/s of input bytes. Each result combines the medians of
opposite module orders. Plain SIMD and the existing SWAR build use the
same upstream length functions. The handwritten AssemblyScript adds an
eight-word prefix and calls the original SWAR function for the remainder.
The documents supply text for length scans. The benchmark times only the
length functions.

| Host and engine | Fixture and input | Plain SIMD | Existing SWAR | Eight-word transform | Handwritten SWAR |
| --- | --- | ---: | ---: | ---: | ---: |
| Ryzen V8 | CITM, UTF-8 | 16,734 | 25,302 | 32,812 | 26,597 |
| Ryzen JavaScriptCore | CITM, UTF-8 | 20,457 | 19,992 | 52,904 | 20,038 |
| Ryzen Wago | CITM, UTF-8 | 17,876 | 12,039 | 40,045 | 12,019 |
| M4 V8 | CITM, UTF-8 | 10,124 | 29,194 | 64,376 | 29,410 |
| M4 JavaScriptCore | CITM, UTF-8 | 9,430 | 27,013 | 60,646 | 27,519 |
| M4 Wago | CITM, UTF-8 | 24,119 | 14,957 | 55,487 | 14,656 |
| Ryzen V8 | Canada, UTF-16 | 67,860 | 21,643 | 40,519 | 37,652 |
| Ryzen JavaScriptCore | Canada, UTF-16 | 75,950 | 18,145 | 57,681 | 60,674 |
| M4 V8 | Canada, UTF-16 | 91,042 | 22,776 | 71,374 | 70,917 |
| M4 JavaScriptCore | Canada, UTF-16 | 89,676 | 23,003 | 70,074 | 71,158 |

The [raw samples](results) include both directions for Canada, CITM and
Twitter, plus five generated text distributions. They also include the
as-simd build with SIMD enabled. For CITM UTF-8 it reached 44,510 and
43,996 MiB/s on Ryzen V8 and JavaScriptCore and 47,445 and 45,854 MiB/s
on M4. The M4 was on AC power with VM activity. The Ryzen snapshots
show some concurrent Rust compilation.

### Window schedules

The table compares the two window sizes with the previous eight-word
pass and existing SWAR. Rates are MiB/s of UTF-8 input, paired across
opposite module orders.

| Engine and fixture | Existing SWAR | Eight-word pass | 256-byte window | 1 KiB window |
| --- | ---: | ---: | ---: | ---: |
| Ryzen V8, mixed text | 19,876 | 7,888 | 18,808 | 20,859 |
| Ryzen JavaScriptCore, mixed text | 17,160 | 7,055 | 16,030 | 17,444 |
| Ryzen Wago, mixed text | 11,491 | 6,065 | 11,739 | 12,622 |
| Ryzen V8, CITM | 26,859 | 33,530 | 43,513 | 42,596 |
| Ryzen JavaScriptCore, CITM | 18,558 | 52,912 | 56,025 | 53,649 |
| Ryzen Wago, CITM | 12,162 | 40,676 | 51,700 | 48,189 |
| M4 V8, mixed text | 19,531 | 11,932 | 17,465 | 22,413 |
| M4 JavaScriptCore, mixed text | 13,460 | 9,421 | 14,459 | 14,190 |
| M4 Wago, mixed text | 10,508 | 8,950 | 11,153 | 12,163 |
| M4 V8, CITM | 25,452 | 60,221 | 64,163 | 60,820 |
| M4 JavaScriptCore, CITM | 27,053 | 62,247 | 67,472 | 63,794 |
| M4 Wago, CITM | 14,554 | 54,753 | 59,935 | 54,386 |

Across all 16 cases, the 256-byte window reached 1.31–1.85× existing
SWAR and 1.16–1.30× the handwritten prefix. The 1 KiB window matched or
beat existing SWAR on mixed UTF-8 on all six host and engine combinations.
On Ryzen JavaScriptCore, dense BMP UTF-8 fell from 6,799 MiB/s to 5,447
with 256-byte windows and 5,646 with 1 KiB windows. Both remain opt-in.

## Reproduce

Use AssemblyScript 0.28.20. The scripts read pinned revisions of utf-as
and json-as from sibling checkouts. Set `UTF_AS_DIR` or pass a second
argument to the fixture script for a different checkout location. Build
the Wago runner with Go and revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=x64
base=build/swar-clean-runs
sh corpora/utf-length/swar-runs/build.sh "$arch"
node corpora/utf-length/swar-runs/fixtures.mjs "$base/fixtures"

repo=$PWD
mkdir -p "$base/wago"
cp corpora/utf-length/swar-runs/wago.go "$base/wago/main.go"
(
  cd "$base/wago"
  go mod init utf-length-wago
  go mod edit -require=github.com/wago-org/wago@v0.0.0 \
    "-replace=github.com/wago-org/wago=$WAGO_SRC"
  go build -mod=mod -o "$repo/$base/wago-runner" .
)

python3 ~/benchmark-lock.py --wait --owner 'as-simd: utf-as length scans' -- \
  sh corpora/utf-length/swar-runs/measure.sh "$arch" "$base/fixtures" "$base/results" "$base/wago-runner"
node corpora/utf-length/swar-runs/report.mjs "$arch" "$base/fixtures" "$base/results"
```

Use `arch=arm64` on Apple Silicon. Set `WAGO_SRC` to the absolute path of
the pinned checkout. To verify the original measurements, pass
`corpora/utf-length/swar-runs/results` in place of `"$base/results"` to
the reporter. It checks fixture and module hashes and recomputes the
sample medians.

Run the window comparison by appending
`plain simd control group8 hand window8 window8k` to both the capture and
report commands. The [window samples](window-results) use that profile list.
