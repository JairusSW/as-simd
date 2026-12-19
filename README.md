<h1 align="center"><pre>╔═╗ ╔═╗    ╔═╗ ╦ ╔╦╗ ╦═╗
╠═╣ ╚═╗ ══ ╚═╗ ║ ║║║ ║ ║
╩ ╩ ╚═╝    ╚═╝ ╩ ╩ ╩ ╩═╝</pre></h1>

`as-simd` is a portable vector layer and AssemblyScript transform. Compile existing AssemblyScript
`v128` and lane intrinsics with `--transform as-simd`. Builds with
`--enable simd` optimize native WebAssembly SIMD. Scalar builds use SWAR,
and the transform can keep intermediate vectors in integer registers.
The package also provides portable `v64`, `v256` and `v512` APIs.

<details>
<summary>Table of Contents</summary>

- [Installation](#installation)
- [Docs](#docs)
- [Usage](#usage)
- [Examples](#examples)
- [Performance](#performance)
  - [Benchmark Overview](#benchmark-overview)
  - [Comparison to SIMD](#comparison-to-simd)
  - [Running Benchmarks Locally](#running-benchmarks-locally)
- [Contributing](#contributing)
- [License](#license)
- [Contact](#contact)

</details>

## Installation

```bash
npm install as-simd
```

## Docs

Half-width (64-bit) usage follows the same value-oriented convention as the
AssemblyScript SIMD API. The complete width-generic surface is summarized in
[API.md](./API.md).

### One API at every width

`v128`, `v256`, and `v512` have the same method names, argument order, generic
parameters, and value semantics. Only the vector parameter/return type and the
width of `bitmask` differ:

```ts
const a128: v128 = v128.splat<i16>(10);
const b128: v128 = v128.add<i16>(a128, a128);

const a256: v256 = v256.splat<i16>(10);
const b256: v256 = v256.add<i16>(a256, a256);

const a512: v512 = v512.splat<i16>(10);
const b512: v512 = v512.add<i16>(a512, a512);
```

The native lane namespaces scale the same way:

| lanes | 128-bit | 256-bit | 512-bit |
|---|---|---|---|
| signed bytes | `i8x16` | `i8x32` | `i8x64` |
| signed 16-bit | `i16x8` | `i16x16` | `i16x32` |
| signed 32-bit | `i32x4` | `i32x8` | `i32x16` |
| signed 64-bit | `i64x2` | `i64x4` | `i64x8` |
| 32-bit floats | `f32x4` | `f32x8` | `f32x16` |
| 64-bit floats | `f64x2` | `f64x4` | `f64x8` |

Each wider namespace mirrors its v128 counterpart, with lane counts embedded
in conversion, narrowing, extension, dot-product, and shuffle method names
scaled to the vector width.

The public API does not expose destination-register forms such as
`v512r.add(dst, a, b)`. Operations take vector values and return vector values,
just like AssemblyScript's native `v128` namespace. `v128_swar` remains
available as an explicit low-level two-`u64` interface.

### Vector widths

- `v32` is a packed scalar value and delegates to the tuned `v64` SWAR kernels.
- `v64` is the allocation-free SWAR hot path.
- `v128`, `v256`, and `v512` are immutable value-semantics facades. Lowercase
  `v256` and `v512` use one raw-width managed object per result rather than a
  tree of 128-bit wrapper objects.
- `v128_swar` is the explicit allocation-free two-half primitive.
- Width-specific implementation code lives independently under
  `assembly/v256` and `assembly/v512`, allowing each width to be tuned without
  changing the shared public signatures.

The generic operations dispatch at compile time. Without `--enable simd`, the
exact same APIs use SWAR. With SIMD enabled, their 128-bit chunks use the
adaptive native/SWAR kernels selected for `v128`; enabling SIMD does not force
every operation through a native instruction.

The repository also retains width-specific register kernels as internal
benchmark and tuning machinery. Those experiments show that the native/SWAR
crossover can change with width:

| representative operation | v256 SIMD build | v512 SIMD build |
|---|---|---|
| i64 add/subtract | SWAR | 4 native chunks |
| integer negation and i32/i64 shifts | SWAR | 4 native chunks |
| u8/u16 rounded average | SWAR | 4 native chunks |
| `all_true<i64>` | SWAR | 4 native chunks |
| bitmask and saturating arithmetic | 2 native chunks | 4 native chunks |

These internal choices are backed by the repository benchmark suite and
protected by WAT code-shape tests; they are not a second public API. A separate
API-parity gate compares all 95 public methods and compiles every signature for
both v256 and v512 in SWAR and SIMD builds.

### Floating-point formats

`as-simd/assembly/float` provides conversions and packed dot products for
OCP FP4, FP6, and FP8, IEEE binary16, and bfloat16. It also provides OCP
MX block conversion and dot products, plus FP32 and FP64 buffer kernels.
Scalar inputs can be narrowed directly from FP32 or FP64 with
round-to-nearest, ties-to-even. The documented overflow
and special-value policies apply to both SIMD and scalar builds.
[Format policies and conformance checks](corpora/float-formats#formats-and-arithmetic).
The SIMD-free ARM64 transform can combine sign changes and eligible
power-of-two scaling in ordinary SIMD loops.
[Packed sign benchmarks](corpora/float-mix/sign.md).

## Usage

### Transform-only flow (recommended)

Use `as-simd` directly as a transform. Its TypeScript implementation follows a
Valent-Block-style pipeline: inline small helpers, remove control-flow shells,
then rewrite the resulting pure Binaryen expression islands bottom-up to a
bounded fixed point, so one contraction can expose another outer fusion. The
domain-specific rules fuse masked bitselects, merge or factor constant masks,
turn addition of disjoint masked fields into one mask, cancel shift/repack
pairs, and avoid expanding a one-bit-per-lane comparison mask when a bitmask or
`any_true`/`all_true` reduction immediately contracts it again. Binaryen's
normal cleanup passes run after these rewrites.

Set `AS_SIMD_OPTIMIZE=0` to disable the extra pipeline for diagnostic builds.
Set `AS_SIMD_OPTIMIZE_DEBUG=1` to print the number of inspected expressions and
successful SWAR fusions.

### Optional Wago native wide-SIMD lowering

When `WAGO_PLUGINS` contains `wide`, SIMD builds recognize adjacent 128-bit
chunks of eligible `v256` and `v512` operations and replace them with ordinary
function imports from `as-simd`. By default, vector operations use standard
`externref` parameters and results, bracketed by pointer-based
`v256.load`/`v256.store` or `v512.load`/`v512.store` imports. Import names are
dedicated, architecture-neutral Wasm-SIMD-style operations such as
`i8x32.add`, `i16x32.mul`, and `v512.bitselect`; numeric Wasm opcodes and
machine instruction names are never part of the guest ABI. A v512 group
remains one 64-byte instruction instead of two independent v256 calls.

With the separate `github.com/JairusSW/wide` Wago plugin installed, Wago
selects the native backend internally: cost-selected AVX-512/ZMM or AVX2/YMM
on amd64 and 128-bit NEON chunks on arm64. Simple operations stay on YMM when
the host cracks ZMM into 256-bit halves; operations that collapse a longer
sequence, such as `i64x8.mul`, use the full width. The imports remain unchanged.
Wago erases the carrier values into registered native register bundles, so an
expression chain has one set of checked input loads and one final store instead
of a linear-memory round trip per operation. No host reference is allocated or
entered into the runtime reference store. Every backend retains validated call
boundaries and checked loads/stores. No custom Wasm section, custom value type,
digest, post-build rewrite, or architecture-specific import is involved.

Until Wide's externref integration is released as a stable tag, install its
current branch explicitly:

```bash
go get github.com/JairusSW/wide@main
```

```go
rt := wago.NewRuntime()
definition := wide.Definition()
digest, err := wago.DefinitionDigest(definition)
if err != nil { panic(err) }
err = rt.LoadPlugins(context.Background(), wago.PluginSet{
  Providers: []wago.PluginProvider{wide.Provider()},
  Selections: []wago.PluginSelection{{
    ID: definition.ID, DefinitionDigest: digest, Direct: true,
    Dependencies: map[string]string{},
    Grants: []wago.AuthorityGrant{
      {Name: wago.AuthorityCompilerTypeDefine,
        Scope: wago.AuthorityScope{Modules: []string{"wide"}}},
      {Name: wago.AuthorityCompilerInstructionDefine,
        Scope: wago.AuthorityScope{Modules: []string{wide.InstructionModule}}},
    },
  }},
})
if err != nil { panic(err) }
mod, err := rt.Compile(wasmBytes)
```

The Wasm validator checks one physical ABI: load is `(i32) -> externref`,
vector operations are `(externref...) -> externref`, and store is
`(externref, i32) -> ()`. These are opaque carrier signatures rather than
runtime object semantics. No host reference is created. The plugin owns the
semantic operation catalog while Wago owns target selection and lowering.

Current automatic v512 recognition covers chunk-independent unary and binary
SIMD operations. The plugin registers reviewed unary, binary, and ternary
virtual kernels directly under the same import module. Automatic ternary
grouping is deliberately left portable when Binaryen aliases prevent the
transform from proving that all three sources are adjacent. Width-crossing
operations likewise retain their portable implementation.

Wide imports are opt-in. Enable them when the corresponding Wago plugin is part
of the build:

```bash
WAGO_PLUGINS=wide npx asc assembly/index.ts --transform as-simd --enable simd
```

`WAGO_PLUGINS` accepts a comma-separated list, such as `wide,other`. Without
`wide` in that list, an ordinary SIMD build stays self-contained.
`AS_SIMD_OPTIMIZE=0` disables the entire transform optimization pipeline,
including custom-instruction call generation.

To verify the emitted ABI against Wide's current `main` branch and the latest
Wago compiler:

```bash
npm run test:wago-wide
```

The integration check verifies the `externref` ABI. Set `WIDE_DIR` or
`WAGO_DIR` to test local checkouts without modifying either checkout, or use
`WIDE_VERSION` and `WAGO_VERSION` to select specific Go module revisions.

CLI:

```bash
npx asc assembly/index.ts --transform as-simd
```

Programmatic `asc.main()`:

```js
await asc.main(["assembly/index.ts", "--transform", "as-simd"]);
```

If a tool expects a direct source entrypoint, use `as-simd/sources`.

To opt into real SIMD codegen, explicitly enable SIMD:

```bash
npx asc assembly/index.ts --transform as-simd --enable simd
```

Without explicit SIMD opt-in, imported `as-simd` APIs compile to strict SWAR.
The transform also redirects AssemblyScript’s generic `v128` API and its six
standard lane namespaces, including `i8x16` and `f32x4`, to SWAR. The same
source can use the native intrinsics when compiled with `--enable simd`.

### Portable vector imports and automatic injection

Portable value-semantics widths can be imported normally from the package:

```ts
import { v64, v128, v256, v512 } from "as-simd";

const a: v256 = v256.splat<i16>(4);
const b: v256 = v256.add<i16>(a, a);
```

With `--transform as-simd`, the imports may be omitted. The transform detects
uses of `v64`, `v128`, `v256`, `v512`, and the twelve wide lane namespaces in
each user source and injects only the missing names. Existing declarations and
manual imports are never overridden. The injected module specifier is derived from the transform's real
package location and the current source file, so it works from the repository
itself as well as flat npm, pnpm, linked, nested, and workspace installs. In
SIMD builds an unimported `v128` remains AssemblyScript's native
type; without SIMD it is redirected to the two-`u64` facade. The other widths
are imported from `as-simd` in both modes and dispatch their 128-bit chunks to
native SIMD or SWAR as appropriate.

For example, this source needs no import when the transform is enabled:

```ts
const a = v256.splat<i16>(4);
const b = v256.add<i16>(a, a);
export const lane0 = v256.extract_lane<i16>(b, 0);
```

Compile it as strict portable SWAR or adaptive SIMD without changing the source:

```bash
npx asc assembly/index.ts --transform as-simd
npx asc assembly/index.ts --transform as-simd --enable simd
```

Set `AS_SIMD_AUTO_INJECT=0` to require explicit imports. Scalar builds
normally inject the two-word fallback for `v128` and the six standard lane
namespaces. Set `AS_SIMD_V128_FALLBACK=0` to disable that injection while
keeping automatic imports for the other widths.

The lowercase `v256` and `v512` value types store all four or eight scalar words
directly in one immutable value object. For a strict zero-allocation low-level
loop, use `v64` or `v128_swar`.

For IntelliSense on global aliases, include:

```json
{
  "include": ["./node_modules/as-simd/globals.d.ts"]
}
```

### Explicit import flow

```ts
import { i8x8 } from "as-simd";

const a = i8x8(1, 2, 3, 4, 5, 6, 7, 8);
const b = i8x8(8, 7, 6, 5, 4, 3, 2, 1);

const sum = i8x8.add(a, b);
const product = i8x8.mul(a, b);
const sat = i8x8.add_sat_s(a, b);

const lane3 = i8x8.extract_lane_s(sum, 3);
```

## Examples

### Lane operations

```ts
import { i8x8 } from "as-simd";

let x = i8x8.splat(5); // [5,5,5,5,5,5,5,5]
x = i8x8.replace_lane(x, 2, -7); // [5,5,-7,5,5,5,5,5]
const v = i8x8.extract_lane_s(x, 2); // -7
```

### Wide vectors

```ts
import { v512 } from "as-simd";

const a = v512.splat<i16>(32000);
const b = v512.splat<i16>(1000);
const sum = v512.add_sat<i16>(a, b);

const last = v512.extract_lane<i16>(sum, 31); // 32767
```

### Arithmetic and comparisons

```ts
import { i8x8 } from "as-simd";

const a = i8x8(10, -2, 30, -40, 50, -60, 70, -80);
const b = i8x8(1, 2, 3, 4, 5, 6, 7, 8);

const sub = i8x8.sub(a, b);
const mul = i8x8.mul(a, b);
const lt = i8x8.lt_s(a, b); // lane masks: 0x00 or 0xFF per lane
const laneMask = i8x8.bitmask_lane(lt); // 0x80 in each truthy lane

// Existing bitmask() returns packed lane bits. ctz(mask) << 3 gives
// the byte shift for the first truthy lane.
const firstByteShift = ctz(i8x8.bitmask(lt)) << 3;

// bitmask_lane() returns a vector-shaped mask. ctz(mask) >> 3 gives
// the first truthy lane index.
const firstLane = ctz(laneMask) >> 3;
```

### Saturating and narrowing operations

```ts
import { i8x8 } from "as-simd";

const hi = i8x8(120, 120, -120, -120, 100, -100, 127, -128);
const lo = i8x8(20, 40, -20, -40, 50, -50, 1, -1);

const satAdd = i8x8.add_sat_s(hi, lo);
const satSubU = i8x8.sub_sat_u(hi, lo);

// narrow from packed i16 lanes in two v64 values -> one i8x8
const narrowed = i8x8.narrow_i16x4_s(0x0001000200030004, 0xfff0fff1fff2fff3);
```

### Shuffle and swizzle

```ts
import { i8x8 } from "as-simd";

const a = i8x8(0, 1, 2, 3, 4, 5, 6, 7);
const b = i8x8(10, 11, 12, 13, 14, 15, 16, 17);

const mixed = i8x8.shuffle(a, b, 0, 1, 8, 9, 2, 10, 3, 11);
const indexed = i8x8.swizzle(a, i8x8(7, 6, 5, 4, 3, 2, 1, 0));
```

## Performance

For the current 24-program comparison, reproducible host measurements, and
remaining optimizer gaps, see the [December 2026 corpus status](corpora/STATUS-2026-12-19.md).

`as-simd` focuses on lane-parallel `i8x8` behavior with multiple implementations:

- scalar mirror (`assembly/scalar/i8x8.ts`) for correctness oracle behavior
- SWAR implementation (`assembly/v64/lanes.ts`) for baseline portability
- SIMD-enabled code paths (compile-time gated by `ASC_FEATURE_SIMD`) where profitable

Correctness is validated by:

- deterministic unit parity tests against scalar
- mode-specific fuzz parity in SWAR and SIMD builds

All generated charts and exact Markdown result tables are in
[charts](./charts/).

### Benchmark Overview

These summaries use the geometric mean across every operation in each
same-width V8 benchmark suite. Each operation gets equal weight, and the
families are not treated as equivalent workloads. The [overview table](charts/chart-overview-v8.md)
includes sample counts, medians, win counts, and the best and worst operation
for each family.

![V8 SWAR and SIMD throughput overview](https://raw.githubusercontent.com/JairusSW/as-simd/refs/heads/main/charts/chart-overview-v8.svg)

![Native SIMD speedup over SWAR on V8](https://raw.githubusercontent.com/JairusSW/as-simd/refs/heads/main/charts/chart-speedup-v8.svg)

The register-kernel chart records internal implementation research used to
choose native SIMD versus SWAR paths. These destination-register helpers are
not a second public API. See the [register benchmark table](charts/chart-register-v8.md)
for exact values.

![Register-backed v128 throughput on V8](https://raw.githubusercontent.com/JairusSW/as-simd/refs/heads/main/charts/chart-register-v8.svg)

The focused wide-kernel chart measures the dedicated fixed-width scheduler.
Its fallback module is compiled without the WebAssembly SIMD feature, while
the adaptive module is compiled with SIMD enabled and still retains SWAR for
operations where two native chunks lose at v256 width. The exact values and
runtime metadata are also available in the
[wide benchmark table](charts/chart-wide-v8.md).

![Dedicated wide-kernel throughput on V8](https://raw.githubusercontent.com/JairusSW/as-simd/refs/heads/main/charts/chart-wide-v8.svg)

The Wago microbenchmark isolates 128 dependent `i8x32.add` operations and
compares the plugin's AVX2/YMM carrier with the paired-v128 and scalar SWAR
implementations. On the measured Ryzen 7 7800X3D host, native lowering takes
1.80× less time than paired v128 and 13.47× less time than SWAR, with zero
allocations in every mode. Exact ten-round values are in the
[Wago v256 benchmark table](charts/chart-wago-v256.md).

![Native v256 byte-add throughput in Wago](https://raw.githubusercontent.com/JairusSW/as-simd/refs/heads/main/charts/chart-wago-v256.svg)

The immutable-value benchmark isolates the documented lowercase facades from
the retained nested compatibility classes. It runs the same splat/add/subtract/
extract expression chain through both representations; the raw-width layout is
2.45× faster for v256 and 3.14× faster for v512 on this V8 host. Exact values
are in the [wide-value benchmark table](charts/chart-wide-values-v8.md).

![Dedicated wide-value throughput on V8](https://raw.githubusercontent.com/JairusSW/as-simd/refs/heads/main/charts/chart-wide-values-v8.svg)

### Comparison to SIMD

Here's some results comparing `i16x4 (SWAR)` versus the native `i16x8 (SIMD)` implementation.

![i16x4-swar-vs-i16x8-simd](https://raw.githubusercontent.com/JairusSW/as-simd/refs/heads/main/charts/chart-i16x4-swar-v-i16x8-simd.svg)

### Running Benchmarks Locally

Benchmarks are run directly on top of `v8` for tighter control over the engine configuration.

For the Wago native/paired/SWAR v256 comparison, keep the Wago checkout at
`../../Wago/wago` or set `WAGO_DIR`, then run:

```bash
npm run bench:wago-v256
npm run charts:wago-v256
```

1. Install the local benchmark prerequisites:

```bash
npm install -g jsvu
jsvu --engines=v8
```

2. Add `~/.jsvu/bin` to your `PATH` and make sure `wasm-opt` is installed:

```bash
export PATH="${HOME}/.jsvu/bin:${PATH}"
sudo apt-get install -y binaryen
```

3. Install project dependencies:

```bash
npm ci
```

4. Run benchmarks:

```bash
npm run bench -- --v8
```

Run one suite and mode explicitly:

```bash
BENCH_SAMPLES=7 npm run bench -- i32x4 --mode swar --v8
BENCH_SAMPLES=7 npm run bench -- i32x4 --mode simd --v8
```

Run the dedicated v256/v512 register-kernel benchmark:

```bash
npm run bench:wide
```

Run the lowercase raw-width value-layout benchmark:

```bash
npm run bench:wide-values
```

Regenerate its chart after the benchmark:

```bash
npm run charts:wide
```

The i8x16, i16x8, i32x4, i64x2, and generic v128 fallback benchmarks are
compiled without the WebAssembly SIMD feature. Transform tests inspect their
emitted WAT and reject any `v128` type or SIMD opcode.

5. Build charts:

```bash
npm run charts
```

## Contributing

Contributions are welcome. For changes to core vector behavior:

1. keep scalar and vector implementations behaviorally aligned
2. update or add deterministic tests in `assembly/__tests__`
3. update or add fuzz checks in `assembly/__fuzz__`
4. run the deterministic, transform, and full multi-mode fuzz suites before
   opening a PR

The full local verification gate is:

```bash
npm run test:transform
npm test
npm run fuzz
npm pack --dry-run
```

The transform gate derives its coverage list from the public sources. It
compiles and executes all 190 public `v256`/`v512` value methods and all 462
functions in the twelve wide lane namespaces in both SWAR and SIMD modes; a new
public method fails the gate until its invocation is covered. Deterministic
scalar edge-value tests additionally oracle every `i64x4` and `i64x8`
operation, including overflow, signed and unsigned shifts, comparisons,
widening, extended multiplication, shuffle, and relaxed lane selection. The
Wago plugin separately byte-compares portable and native execution for every
catalogued unary, binary, and ternary wide kernel.

Prefer narrowly scoped commits with Conventional Commit messages.

## License

This project is distributed under an open source license. Work on this project is done by passion, but if you want to support it financially, you can do so by making a donation to the project's [GitHub Sponsors](https://github.com/sponsors/JairusSW) page.

You can view the full license using the following link: [License](./LICENSE)

## Contact

Please send all issues to [GitHub Issues](https://github.com/JairusSW/as-simd/issues) and to converse, please send me an email at [me@jairus.dev](mailto:me@jairus.dev)

- **Email:** Send me inquiries, questions, or requests at [me@jairus.dev](mailto:me@jairus.dev)
- **GitHub:** Visit the official GitHub repository [Here](https://github.com/JairusSW/as-simd)
- **Website:** Visit my official website at [jairus.dev](https://jairus.dev/)
- **Discord:** Contact me at [My Discord](https://discord.com/users/600700584038760448) or on the [AssemblyScript Discord Server](https://discord.gg/assemblyscript/)

### Optimizing existing SIMD code

Compile the same AssemblyScript entry point with `--transform as-simd --enable simd -O3` to use the portable optimizer. Source code can use the standard lane namespaces, vector constructors, and vector loads and stores. Omit `--enable simd` to select the two-word SWAR fallback.

Portable SWAR speed builds fold widened saturating arithmetic back into byte or halfword lanes and use packed integer operations for signed clamps. The PCM and luma corpus runs the same Wasm on V8, JavaScriptCore, and Wago with the target and engine both unset. [Portable saturation reproductions](corpora/saturating-mix/CROSS-SIGN.md#one-portable-wasm-build-for-both-hosts).

For complete XXH64 hashing at 64 KiB, the default transform converts two pairs of SIMD accumulators to four scalar 64-bit words. On a Ryzen 7 7800X3D this delivered 2.06× pure SIMD throughput on V8 and 2.69× on JavaScriptCore, within 0.1% of the handwritten GP implementation in direct comparisons. On an Apple M4 Max, enabling the same rule improved 64 KiB throughput by 3.19× on V8 and 4.30× on JavaScriptCore. [XXH64 implementation and measurements](corpora/README.md#complete-xxh64-hashing).

The transform can accumulate integer lane sums in SIMD registers across iterations. A complete grayscale raster comparison measuring absolute error, squared error and brightness reached 2.28–2.30× plain SIMD on Ryzen/V8 and 1.58–1.59× on M4/JavaScriptCore. The portable profile also folds per-record flag intersections, unions and XOR checksums in vector registers. [Raster comparison](corpora/README.md#horizontal-integer-sums-and-grayscale-image-comparison), [bitwise reductions](corpora/README.md#bitwise-reductions-across-records).

When a pointwise SIMD loop produces a buffer and the next loop computes its peak or sum, the transform can feed each result directly into the reduction while writing the same buffer. Across three 1 MiB audio and image pipelines, the generated code reached 1.51–2.71× plain SIMD across V8, JavaScriptCore and Wago on Ryzen and M4. [Fixtures and throughput](corpora/map-fusion/README.md#fusing-a-map-with-output-statistics).

The same pass can fuse a SIMD sum or peak with an integer lane count over the output. These pipelines reached 1.54–2.98× plain SIMD from 64 KiB to 4 MiB across the six host and engine combinations. The ARM64 profile packs halfword and word sign masks before counting them. [Mixed statistics and paired comparisons](corpora/map-fusion/README.md#computing-two-output-statistics-in-one-pass).

For independent outputs, the x64 V8, JavaScriptCore, and Wago speed profiles fuse two adjacent SIMD loops that share an input. At 1 KiB and above, a group of four vectors feeds both outputs from the same loads. The original loops handle overlapping buffers and accesses that could trap. [Independent-output fixtures and throughput](corpora/map-fanout).

The ARM64 speed profiles can share three input loads between a floating-point map and a 64-bit fingerprint. The fused loop uses SIMD for the preview and fingerprint seed and runs the two hash chains in integer registers. [Three-channel fixture and measurements](corpora/map-fanout#three-channel-preview-and-fingerprint).

The ARM64 Wago, x64 V8, and x64 JavaScriptCore speed profiles forward intermediate vectors between adjacent passes. The x64 speed profiles and ARM64 Wago can also fuse two producers with a third pass that reads both outputs. Eligible two-pass loops allow exact input and output aliases once the last original read is complete. [Dependent-output fixtures and throughput](corpora/map-fanout#dependent-output-passes).

ARM64 and x64 speed profiles also forward two dependent maps into a trailing vector summary and an independent 16-bit lane count. ARM64 packs four lane masks into one scalar popcount. x64 counts each mask directly. [PCM and luminance benchmarks](corpora/map-fanout#forwarding-output-into-statistics).

When a vector copy precedes a weighted byte checksum of the same input, the native SIMD transform can fuse both traversals. On a complete zlib stored-block encoder this reached 3.14–5.15× plain AssemblyScript across Ryzen and M4 on V8 and JavaScriptCore, and 0.999–1.020× an independently handwritten fused encoder. With SIMD disabled, packed integer multiplies and a GP word copy reached 1.28–2.83× the original native build across the same two hosts and engines. The original uses SIMD for the copy and a byte-at-a-time checksum. [Source, build and measurements](corpora/README.md#automatic-copy-and-checksum-fusion).

For a complete mono FLAC encoder, the portable native transform recognizes a byte-at-a-time CRC-16 table loop and folds 32 input bytes per iteration using eight independent SIMD residues. Across three PCM inputs on Ryzen, this reached 2.94–13.95× plain SIMD and 0.98–1.22× the handwritten SIMD implementation in the same encoder. [Implementation and reproducible results](corpora/README.md#complete-lossless-audio-encoding).

The default transform batches independent byte-mask counts in vector registers. On the pinned utf-as UTF-8 to UTF-16 length function, the drop-in build reached 2.50× plain SIMD throughput on the Twitter payload and 2.67× on CITM under Ryzen/V8. JavaScriptCore reached 2.18× and 2.33× on the same files. The Canada payload stayed within 2% of baseline on both engines. [Reproduction and measurements](corpora/README.md#batched-comparison-counts-in-utf-as).

The transform also coalesces independent scalar word permutations into SIMD shuffles. At 64 KiB on Ryzen/V8, unchanged 16-, 32- and 64-bit endian conversion loops reached 11.04×, 5.83× and 4.33× the original scalar throughput. The generated scalar and SIMD implementations were within 1% of one another. Overlapping and potentially trapping spans retain their scalar store order. [Programs, checks and results](corpora/README.md#endian-conversion-from-simd-and-scalar-swar).

With scalar SWAR input, the transform can collapse the software bit-count sequence to Wasm `popcnt`. With ordinary SIMD input, x64 can issue two scalar population counts and store the results directly. Across three word-counting workloads on Ryzen the SIMD rewrite reached 1.66–1.73× plain SIMD on V8 and 1.98–2.14× on JavaScriptCore. ARM64 keeps the vector reduction. [Sources and measurements](corpora/README.md#population-counts-in-bitmap-words).

In SIMD-free speed builds, the optimizer combines constant byte comparisons and counts the matches directly in packed integer words. The ARM64 profiles factor the common sign check out of each byte class and batch matches across blocks where that improves throughput. The batched V8 profile raised the eleven scanners' geometric mean by 27% at 1 MiB. [Scanner benchmarks and reproduction](corpora/swar-byte-counts).

The transform recognizes integer lane minima and maxima expressed with Boolean masks. On a Ryzen 7 7800X3D, a three-pixel median filter compiled to the same Wasm as handwritten SIMD min/max and reached 2.68× the original SIMD throughput on V8 and 2.17× on JavaScriptCore for a 64 KiB grayscale row. [Filter and measurements](corpora/README.md#selecting-lane-extrema-with-boolean-masks).

For loops with repeated vector literals, the transform can materialize up to six constants before the loop and reuse them across iterations. This helped small byte classifiers as well as arithmetic kernels. Across 24 independently compiled programs the current default profile measured 1.83× plain SIMD on Ryzen/V8 and 1.85× on Ryzen/JavaScriptCore at 64 KiB. `AS_SIMD_LOOP_CONSTANTS=0` restores the earlier scheduling profile. [Measurements and reproduction commands](corpora/README.md#current-standalone-comparison).

The portable SIMD pipeline converts supported byte predicates to nibble-table lookups and groups straight-line iterations of counted vector loops. It combines induction-variable updates while preserving the order of memory accesses, including overlapping buffers. Set `AS_SIMD_TARGET=arm64` for an ARM64 deployment to fuse sign-mask extraction after lane-wise Boolean operations. A single Wasm build can still run on any SIMD-capable engine.

The default transform groups masked vector tests and narrowing stores in eligible packing loops. In the installed utf-as UTF-16-to-UTF-8 encoder, this reached 2.76× plain SIMD for ASCII text on Ryzen/V8 and 1.82–1.94× on Ryzen/JavaScriptCore. Mixed-text results vary by input and engine. Set `AS_SIMD_PACK_PREFIX=0` to compare the scheduling rule in isolation. [Complete document timings and reproduction commands](corpora/README.md#grouped-packing-in-the-installed-utf-as-encoder).

Scalar builds preserve inline 16-byte vector fields in managed classes and `@unmanaged` records. The collector traces adjacent references and skips the vector bytes. Code can use `offsetof<T>()`, read the raw bytes, or write through a vector field, including when a generic field specializes to `v128`. [Unmanaged layout test](transform/__tests__/vector-record-layout.test.mjs), [managed layout and collection tests](transform/__tests__/managed-record.test.mjs).

The [runnable corpus](corpora/README.md) includes 24 kernels, handwritten scheduling experiments, and adapters for json-as and utf-as. Use `AS_SIMD_BYTE_SET=0` and `AS_SIMD_UNROLL=0` to isolate passes. The plain-SIMD benchmark baseline uses the same source, compiler and optimization level with the as-simd transform omitted.

For a same-host build, set `AS_SIMD_TARGET=native` to select the architecture of the process running the compiler. An x64 process selects the x64 profile and an ARM64 process selects the ARM64 profile. Leave the target unset for a portable deployment, or specify the deployment architecture when cross-compiling.

The native speed profiles for V8, JavaScriptCore, and Wago replace SIMD square roots in constant-threshold comparisons with exact comparisons on the input. The transform handles FP32 and FP64 and preserves rounding at the cutoff. Set `AS_SIMD_SQRT_COMPARISONS=0` to disable the pass. [Square-root gate benchmarks and reproduction](corpora/sqrt-compare).

The same profiles remove SIMD divisions by finite nonzero constants when the quotient is used in a constant-threshold comparison. The transform computes the exact cutoff for each lane, including mixed positive and negative divisors. Set `AS_SIMD_DIV_COMPARISONS=0` to disable the pass. [Division gate benchmarks and reproduction](corpora/div-compare).

The native V8 and Wago profiles on ARM64 and the native V8, JavaScriptCore, and Wago profiles on x64 can propagate an exact cutoff through several rounded SIMD operations. This can reduce a gain, offset, and normalization chain to one comparison. Set `AS_SIMD_AFFINE_COMPARISONS=0` to disable the pass. [Calibration gate benchmarks and reproduction](corpora/affine-compare).

The native speed profiles can use an integer range check for a scalar floating-point validity gate alongside SIMD arithmetic. Set `AS_SIMD_FLOAT_RANGES=1` to opt into vector ranges as well or `AS_SIMD_FLOAT_RANGES=0` to disable the pass. [Scalar and SIMD range benchmarks](corpora/float-range).

The native speed profiles can replace comparisons on rounded SIMD values with exact input cutoffs. The rule can also remove preceding gain, offset, and division operations when their operands are constant. Set `AS_SIMD_ROUND_COMPARISONS=0` to disable the pass. [Rounded threshold benchmarks and reproduction](corpora/round-compare).

The native speed profiles can replace a floating-point comparison after integer conversion with an integer comparison. This preserves the conversion's rounding boundary and keeps scalar gates on the general-purpose integer path alongside SIMD arithmetic. Set `AS_SIMD_INT_FLOAT_COMPARISONS=0` to disable the pass. [Integer-conversion benchmarks and reproduction](corpora/int-float-compare).

The tuned SIMD speed profiles also remove both conversions in a comparison between two dynamic integer values when each conversion is exact. The five-kernel Ryzen capture reached 1.54–1.95× plain SIMD at 1 MiB across V8, JavaScriptCore, and Wago. Set `AS_SIMD_INT_FLOAT_PAIRS=0` to disable the pair rule. [Dynamic gate benchmarks and reproduction](corpora/int-float-pairs).

The same profiles fuse widened comparisons and mask packing for per-lane cutoffs and mixed-sign inputs. The five-kernel Ryzen capture reached 2.37–2.41× plain SIMD on V8 and 2.31–2.35× on Wago at 1 MiB. [Packed comparison benchmarks and reproduction](corpora/extended-narrow-masks).

The tuned x64 SWAR profiles also combine mixed-sign ordered comparisons with their sign overrides before expanding packed lane masks. This reached 1.82–2.10× the previous allocation-free SWAR throughput on Ryzen at 1 MiB. [SIMD-free packed comparison results](corpora/extended-narrow-masks#combining-the-comparison-and-sign-override).

The x64 JavaScriptCore and Wago speed profiles fuse signed, unsigned, and wrapping integer bounds into a single interval test. At 1 MiB across five kernels, JavaScriptCore reached 1.41–1.65× plain SIMD and Wago reached 1.98–2.19×. Set `AS_SIMD_LANE_INTERVALS=0` to disable the pass. [Per-lane and scalar interval benchmarks](corpora/lane-intervals).

The ARM64 speed profile groups two-input SIMD mismatch scans. It tests four blocks at a time and uses the original loop to locate the exact mismatch. On Wago, one end-relative byte index drives eligible two-pointer loops. Set `AS_SIMD_COMPARE_SCANS=0` to disable the pass. [Mismatch scan benchmarks](corpora/compare-scan).

Whole-record equality counts in the ARM64 speed profile pack each group's matches into SIMD lanes and reduce the counters after the loop. Set `AS_SIMD_NATIVE_RECORD_COUNT=0` to disable the pass. [Record count benchmarks](corpora/vector-equality/native.md).

The ARM64 speed profile also fuses XOR difference stores with whole-record counts. It checks for overlap before loading multiple records ahead of the stores. On V8, it splits the zero tests between SIMD and integer registers. Set `AS_SIMD_DELTA_COUNT=0` to disable the pass. [Fused delta benchmarks](corpora/delta-count).

The ARM64 SIMD-free profiles for V8, JavaScriptCore, and Wago batch masked record comparisons and share masks across both halves of a record. Set `AS_SIMD_WORD_MASKED_RECORDS=0` to disable the pass. [Masked SWAR benchmarks](corpora/vector-equality/masked.md).

The ARM64 and x64 profiles simplify packed lane equality tests consumed by a Boolean OR reduction. They retain exact masks wherever an individual lane is observable. [Byte and halfword scan throughput](corpora/packed-zero).

In SIMD-free builds, as-simd recognizes the utf-as validator and lowers complete 64-byte input blocks to packed integer words. On ARM64, V8 and JavaScriptCore replace eligible lookback shifts with direct loads, while Wago shares the ED and F4 continuation check. The original validator handles the tail and potentially trapping spans. The ordinary SIMD source compiles through the same transform entry point. [Full-document throughput on V8, JavaScriptCore, and Wago](corpora/utf-as/packed-words).

The ARM64 profile narrows wide SIMD shifts when a byte mask removes the cross-byte bits. With the matching V8 or JavaScriptCore hint, it also groups ASCII windows and merges carry checks when it recognizes the UTF-8 validator loop. The optimized public validator reached 1.62× plain SIMD on mixed text on M4 JavaScriptCore. [Complete validator and GF(256) reproduction](corpora/utf-as/byte-shift).

Set `AS_SIMD_TARGET=x64` to select GP sign tests and range-proven widening dot products for AMD64. The optimizer can also synthesize signed range checks and masked equality tests for byte predicates. In scalar builds, Boolean and lane operations over vector loads can keep intermediate values in two integer words, including loads addressed by sums and differences of `usize` locals. Set `AS_SIMD_WORD_EXPRESSIONS=0` to isolate this optimization.

The x64 SIMD profile simplifies unsigned lane comparisons when masks, shifts, or widening prove that the operands share their sign bit. Comparisons at the unsigned midpoint reduce to sign tests. [Code and runtime comparisons](corpora/lane-comparisons).

For SIMD-free integer workloads, `AS_SIMD_WORD_ARITHMETIC=1` enables the experimental packed-arithmetic profile. It splits eligible vector locals into integer words and selects addition and rotation schedules using `AS_SIMD_TARGET` and `AS_SIMD_ENGINE`. On x64 and ARM64 it also simplifies packed unsigned byte min and max and fuses wrapping 16-bit gain and bias. Keep using the ordinary AssemblyScript vector operations. [BLAKE3 builds and runtime comparisons](corpora/blake3/README.md#packed-additions-and-rotations), [byte min/max benchmarks](corpora/byte-windows), [16-bit gain and bias benchmarks](corpora/broadcast-multiply).

Set `AS_SIMD_WORD_HELPERS=1` alongside that profile to retain the two-word representation across eligible private functions using ordinary `v128` parameters and return values. [Helper benchmarks and reproduction](corpora/README.md#simd-free-vector-helpers).

At `-O3` with Wasm SIMD disabled, eligible stores in sources that use floating-point SIMD arithmetic automatically keep intermediate vectors in two integer words across private helpers. The ARM64 V8 profile also localizes scratch words in private-memory modules. Set `AS_SIMD_WORD_HELPERS=0` to isolate helper lowering or `AS_SIMD_WORD_SCRATCH=0` to isolate scratch localization. [Floating-point preview and fingerprint benchmarks](corpora/map-fanout#packing-the-simd-free-preview).

SIMD-free `-O3` builds also keep eligible 64-bit vector accumulators in integer locals when the source uses constant lane replacement and multiplication. The transform removes scratch when the module can keep it private. [XXH64 source, controls, and runtime comparisons](corpora/xxhash64/stripe#keeping-the-simd-free-accumulators-in-integer-locals).

The ARM64 V8, JavaScriptCore, and Wago profiles also fold widened byte and halfword midpoints before boxing in SIMD-free builds. This covers signed PCM mixing and unsigned frame blending, with rounding toward either infinity. Set `AS_SIMD_WORD_ROUNDED_AVERAGE=0` to isolate the fold. [Midpoint source, oracles, and runtime comparisons](corpora/frame-blend#simd-free-midpoints).

These ARM64 profiles can keep the upper halves of intermediate vectors in locals after lowering a packed store. The optimizer proves that every read of a private scratch word is preceded by a local definition. Set `AS_SIMD_PACKED_STORE_SCRATCH=0` to isolate this preset. [Packed-store results across the 24-program corpus](corpora/cohort/README.md#private-scratch-for-packed-stores).

When a floating-point arithmetic result feeds another floating-point operation, eligible SIMD-free stores keep the intermediate lanes in `f32` or `f64` locals and pack the final result. Set `AS_SIMD_WORD_FLOAT_LANES=0` to isolate that optimization. [Scalar lane timings and reproduction](corpora/map-fanout#retaining-floating-point-lanes).

The ARM64 V8, JavaScriptCore, and Wago profiles can also fuse adjacent SIMD-free maps in floating-point sources. They share input loads across separate output buffers after checking that the full spans are valid and independent. The Wago profile localizes scratch values through non-trapping arithmetic in fused maps. Set `AS_SIMD_WORD_MAP_FUSION=0` to isolate loop fusion. [Shared-load benchmarks](corpora/map-fanout#sharing-loads-between-simd-free-maps).

With Wasm SIMD disabled at `-O3`, eligible private helpers that return lane masks or booleans also keep their inputs in two words. Set `AS_SIMD_WORD_MASK_HELPERS=0` to compare the previous fallback. [JSON, UTF-8, and PCM scan benchmarks](corpora/mask-helpers).

For scalar targets the transform groups constant lane shuffles into word masks and shifts, combines complete horizontal integer AND/OR/XOR reductions through both the lane namespaces and generic `v128` intrinsics, and reuses private storage for loop loads consumed by bitwise operations. On Ryzen these rules and automatic CRC folding let the SIMD-disabled FLAC encoder reach 2.18–3.83× the throughput of its original native-SIMD code across three recordings and two engines. Native SIMD with the transform ran fastest in all six comparisons. [Encoder, build and paired measurements](corpora/README.md#complete-lossless-audio-encoding)

For long integer shift, mask and multiply chains, the x64 profile can assign independent iterations to SIMD and general-purpose registers. The portable optimizer also recognizes byte-wise SIMD arithmetic whose output bits are XORs of selected input bits and constants. When two small lookup tables can represent that mapping exactly, it synthesizes their contents and replaces the chain with SIMD shuffles. The x64 profile extends this rule to eligible eight-byte SWAR stores in a SIMD-enabled module. The compiler checks byte boundaries, sign extension and live local values before rewriting. To isolate the two optimizations, use `AS_SIMD_MIXED_LANES=0` and `AS_SIMD_NIBBLE_TABLES=0`. [Reproducible two-shard recovery benchmarks](corpora/README.md#synthesizing-lookup-tables-from-arithmetic).

With `--enable relaxed-simd`, the x64 optimizer can select a relaxed swizzle for masked or shifted indices proven to fit in four bits.

AssemblyScript's Relaxed SIMD intrinsics also compile with just
`--enable simd` and the transform. The fallback uses the deterministic
WebAssembly operations on native vectors, including signed dot products,
saturating truncation, and separate multiply and add roundings. Builds
with `--enable relaxed-simd` use the native relaxed instructions. Builds
with SIMD disabled use the scalar fallback. [WebAssembly numeric semantics](https://webassembly.github.io/spec/core/exec/numerics.html).

On Ryzen, the AMD64 profiles schedule the four-byte dot into two halfword
dots. At 1 MiB this reached 1.42× the prior base-SIMD schedule on V8,
1.62× on JavaScriptCore, and 1.72× on Wago. [Sources and paired timings](corpora/dot/README.md#four-byte-dots-with-base-simd).

The same profiles recognize ordinary widened SIMD products and pairwise
sums in signed and unsigned four-byte accumulators. On Wago, the unsigned
stream reached 1.90× stock SIMD at 1 MiB. [Ordinary SIMD corpus and timings](corpora/dot/README.md#recognizing-ordinary-simd-dots).

With SIMD disabled, `-O3` builds can lower the same widening and reduction
pattern without allocating intermediate vectors. The transform follows
private helpers and selects integer arithmetic by signedness and runtime.
[M4 and Ryzen SIMD-free timings](corpora/dot/README.md#allocation-free-dots-with-simd-disabled).

Run `node transform/__tests__/relaxed-simd.test.mjs` after building the
transform to produce all three variants. Run the base-SIMD self-check
in Wago with `wago run build/transform-tests/relaxed/strict.wasm --bare -e check`.

With SIMD disabled, literal `i8x16.swizzle` tables can lower to packed GP operations across eight indices at a time. The lookup retains zero for out-of-range indices. Set `AS_SIMD_WORD_NIBBLE_LOOKUP=0` to isolate the rewrite. [Lookup corpus and correctness checks](corpora/nibble-lookup).

The transform also synthesizes nonlinear four-bit substitutions from Boolean operations in existing SIMD code or eligible 64-bit SWAR stores. It can replace a sequence of masked whole-byte exchanges with a single fixed shuffle. With both optimizations, PRESENT-80 key expansion and 64 KiB encryption measured 1.62× plain SIMD on Ryzen/V8 and 1.90× on Ryzen/JavaScriptCore using the default profile. The ARM64 profile uses a byte-lane shift for the lookup index. [Source, handwritten comparison and measurements](corpora/README.md#nonlinear-nibble-circuits-and-present-80).

Set `AS_SIMD_ENGINE=wago` when targeting Wago to keep AssemblyScript's original SIMD output when the transform finds no applicable rewrite. When a rewrite matches, this profile applies the normal target-specific pipeline. [BLAKE3 and Wago comparison](corpora/blake3/README.md#wago).

For AMD64 deployments on Bun/JavaScriptCore, set `AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=jsc` when compiling. This groups Boolean operations on same-width lane masks before extracting their bits into an integer register. The x64 default retains a schedule measured on V8.

The ARM64 and x64 V8 and JavaScriptCore profiles tune eligible `i64x2.mul` buffer loops at `-O3`. V8 alternates independent GP and SIMD blocks for one-input streams. JavaScriptCore uses GP arithmetic for one-input streams and the mixed schedule for two-input streams on x64. Set `AS_SIMD_I64_PRODUCT=0` to disable this pass. [Qword product benchmarks and reproduction](corpora/qword-products/README.md).

The ARM64 and AMD64 speed profiles also factor equal wrapping `i64x2` scales across two independent inputs. V8 on ARM64 and JavaScriptCore on AMD64 use mixed GP and SIMD arithmetic for eligible two-input loops. With SIMD disabled, the transform keeps eligible literal coefficients and input locals in GP words through the factored product. [Factored SIMD, allocation-free SWAR, and handwritten comparisons](corpora/affine-products/README.md).

The tuned speed profiles lower sparse `i64x2` coefficients to shifts and arithmetic and can specialize 32-bit coefficients with widened partial products. This runs after loop scheduling and can shorten the SIMD work in mixed GP and SIMD loops. [Benchmarks and replay commands](corpora/qword-constants/README.md).

On x64, paired population counts of the same UTF-16 lane predicate can share one byte classifier and mask extraction. Set `AS_SIMD_PACK_PREDICATES=0` to isolate this rule. The runnable corpus includes exhaustive code-unit checks and a handwritten packed-SIMD comparison.

Scalar builds also specialize generic memory helpers for `v128`. For example, `load<T>`, `store<T>`, `sizeof<T>()` and `alignof<T>()` use vector layout when called with a vector alias from another module. Generic `isVector`, `isManaged` and `isReference` predicates classify the fallback as a native vector, including when the compiler infers the type from a value. SIMD code in AssemblyScript packages imported from `node_modules` uses the same fallback as application source.

The x64 transform can turn `src + offset` and `dst + offset` into independent stream pointers inside unrolled loops. For loops guarded by `pos + width <= length`, it can compute a stop position for full groups and use the original loop for the tail. The corpus includes indexed and handwritten pointer versions of thirteen buffer kernels.

At `-O3`, the AMD64 profiles also lower indexed pointwise SIMD maps to cursor loops that process consecutive vectors in source order. This applies with `AS_SIMD_TARGET=x64` alone or with a V8, JavaScriptCore, or Wago engine hint. Set `AS_SIMD_NATIVE_INDEXED_STREAMS=0` to disable the indexed source rewrite. [Reproduction and AMD64 rates](corpora/word-indexed/README.md#amd64-pointwise-defaults).

The scalar fallback keeps `new StaticArray<v128>(length)` in inline storage when the compiler can follow each use through local aliases, standalone reassignments, conditional expressions, parameters and returned values of private functions, including functions reached through direct named and namespace-qualified calls between application modules. Local type aliases for vector elements and their static arrays also preserve this layout, including forward alias chains. Named re-exports and single-source star re-exports can forward a private factory through multiple modules. Directory imports and explicit index imports preserve the same inline record layout, including when a module imports the same factory under multiple names. Indexing, length and raw address access preserve the native 16-byte stride. The analysis also supports `at(index)` and follows the array returned by `reverse()`, `copyWithin(...)` and `fill(value, start?, end?)` through chained calls, local aliases and private function returns. An explicit `slice<StaticArray<v128>>()` makes an independent allocation with the same inline stride, including when returned to a raw Wasm caller. Instance and static `concat` also keep both inputs and the result inline when the result is a static array. They allocate one result and copy the two spans of 16-byte records. Set `AS_SIMD_PACKED_CONCAT=0` to isolate this optimization. [Sources and throughput](corpora/vector-concat).

Raw Wasm entry modules can expose inline buffers alongside functions, imports and numeric literal constants. When the exported signatures use scalars and explicit `StaticArray<v128>` types, the transform checks all exported producers and consumers together. Typed vector-array literals also retain inline storage, including zero-filled holes. A private generic identity function preserves inline storage across explicit and inferred calls. A producer whose implementation may inspect the representation keeps the interface on its existing representation.

Generated JavaScript bindings and other escaping uses can still use managed vector references. For exported functions returning `Array<v128>` or `StaticArray<v128>`, the fallback scans the array and supplies zero-vector objects for unwritten elements. This also handles nested arrays, imported type aliases, and re-exports. Nullable arrays preserve their null value. This lets the generated JavaScript bindings pass the array back to Wasm. Reading an unwritten element of these arrays yields an all-zero vector, including through standard array callbacks. Code that observes their native byte layout needs separate verification.

On x64 the transform also groups first-match scans over private memory. It checks the full read-ahead range and uses the original loop to locate the exact lane. For UTF-16 equality predicates it can narrow adjacent blocks before comparing when the byte values preserve the original matches. Set `AS_SIMD_GROUP_SCANS=0` or `AS_SIMD_PACK_SCANS=0` to isolate these optimizations.

The optimizer also recognizes counted loops that copy or fill whole vectors in private memory. For in-bounds spans of at least 1 KiB it can emit `memory.copy` or `memory.fill` when the target supports bulk memory. Overlapping forward copies with a destination inside the source keep their original element order. Set `AS_SIMD_BULK_MEMORY=0` to disable this rule. The [reproducible corpus](corpora/README.md) includes plain SIMD, handwritten and automatic builds.

For x64, first-match scans can reuse a comparison mask for both the branch and the lane index. When a source returns the number of lanes for an empty mask, the transform can insert a sentinel bit and use one trailing-zero count for both outcomes. `AS_SIMD_SHARED_MASKS=0` disables this scheduling rule and `AS_SIMD_MASK_SENTINEL=0` isolates mask reuse.

The ARM64 speed profiles can test a fixed subset of a SIMD bitmask directly in SIMD. The AMD64 profiles also use this for 16-bit zero tests. A vector selection and boolean reduction replace the integer gather when the mask is only compared with a constant. This covers image alpha, PCM channels, and record flags in ordinary AssemblyScript. Set `AS_SIMD_SELECTED_MASK_TESTS=0` to isolate the pass. [Sources, throughput, and handwritten comparison](corpora/selected-mask-tests).

SIMD-free speed builds check the same selected lane bits in the two packed words and use word locals for eligible captured vectors. Set `AS_SIMD_WORD_SELECTED_MASK_TESTS=0` to isolate the rule. [SIMD-free comparison and reproduction](corpora/selected-mask-tests#simd-free-lowering).

The ARM64 speed profiles can pack a full comparison mask into one GP word and get the first matching lane or the lane count with one zero count. This removed the branch in two packet-based text filters and reached 1.68–2.81× plain SIMD throughput at 64 KiB. The ARM64 V8 profile uses a leading-zero count to keep the operation inline. Set `AS_SIMD_PACKED_LANE_SENTINEL=0` to isolate the rule. [Sources, handwritten comparison, and timings](corpora/branch-masks).

The ARM64 V8 speed profile also lowers ordinary 64-bit `ctz` operations to inline GP arithmetic. Long-integer JSON validation gained 18.5%, and four complete Classic layouts gained 1.4–9.6% in validation. `AS_SIMD_INLINE_CTZ64=0` restores the previous lowering. [Full JSON and SIMD-free UTF comparisons](corpora/inline-ctz).

The default scheduler can run selected iterations of a single-input 64-bit lane multiply or shift chain on GP registers alongside SIMD iterations. For three independently compiled hash and PRNG loops at 64 KiB, this improved throughput 1.30–1.98× on an M4 Max running V8 and 1.32–1.69× on JavaScriptCore. The x64 JavaScriptCore profile keeps single-stream multiply chains in GP registers throughout the unrolled loop. For batched MurmurHash3 and XXH64 finalization this reached 1.88–1.89× plain SIMD throughput and 1.03× handwritten GP throughput on Ryzen. Packed nibble arithmetic is supported when the vector expression consists of lane-local shifts and Boolean operations. Ordinary SIMD source needs no annotations. Set `AS_SIMD_MIXED_LANES=0` to measure the existing vector schedule.

Single-input 64-bit multiply chains with runtime shift counts alternate SIMD and GP iterations in portable builds and in AMD64 V8 and Wago builds. The three ARM64 profiles and AMD64 JavaScriptCore use GP lanes throughout the unrolled group. [Runtime-shift results and reproduction](corpora/alu-mix/runtime-shifts.md)

Portable SIMD builds retain overlapping input vectors across iterations of eligible dense and sparse fixed-point filters. A guard checks both memory spans before using the rolling loop. [FIR corpus and portable benchmark results](corpora/integer-fir/README.md#portable-default-for-dense-and-sparse-filters)

For ARM64, the scheduler also combines complementary 64-bit shifts into GP rotates. The engine profile can alternate SIMD and GP iterations or pair GP results for a single SIMD store. At 64 KiB, two hash rounds reached 2.80× plain SIMD on V8, 2.43× on JavaScriptCore, and 2.23× on Wago. [Sources, variants and measurements](corpora/alu-mix/rotations#arm64-defaults-and-memory-scheduling).

The SIMD-enabled transform recognizes scalar SWAR word packing across adjacent stores, including the ASCII fast paths in utf-as. The original store order and trap boundaries are preserved. Set `AS_SIMD_GP_PACKING=0` for a same-profile comparison. The [UTF corpus](corpora/README.md#packing-gp-words-in-the-installed-utf-as-transcoders) includes the complete codec results and handwritten controls.

The portable and x64 profiles can also schedule loops whose inlined helpers select an operation by a constant argument. Five record comparison and UTF-16 tag-counting cases reached 1.18–1.66× plain SIMD on the Ryzen 7 7800X3D and matched handwritten throughput within 1% across V8 and JavaScriptCore. Set `AS_SIMD_LATE_LOOPS=0` to compare the previous schedule. [Programs and measurements](corpora/README.md#scheduling-loops-after-helper-inlining)

The transform can keep independent integer sums in SIMD registers across a whole loop. On two complete grayscale images derived from the Canada GeoJSON, the default build computed absolute error, squared error and brightness in one pass at 2.28–2.30× plain SIMD on Ryzen/V8, 1.81× on Ryzen/JavaScriptCore, 2.24–2.26× on M4/V8 and 1.58–1.59× on M4/JavaScriptCore. Both inputs and the scalar oracle are reproducible. [Sources, hardware results and build commands](corpora/README.md#horizontal-integer-sums-and-grayscale-image-comparison)

For JavaScriptCore deployments, `AS_SIMD_ENGINE=jsc` groups four ordered operations in eligible multi-input loops. On six independently compiled audio, imaging and bitmap programs it reached 1.30× the previous portable throughput on Ryzen and 1.23× on M4, matching handwritten throughput on both. [Standalone results](corpora/README.md#six-independently-compiled-multi-input-streams)

On x64, `AS_SIMD_ENGINE=v8` and `AS_SIMD_ENGINE=jsc` also schedule four outputs together for eligible bitwise loops with three vector loads. The guarded schedule starts at 4 KiB and can be disabled with `AS_SIMD_GROUPED_STORES=0`. [RAID parity benchmarks](corpora/bitmap).

On ARM64, `AS_SIMD_ENGINE=wago` selects four-vector end-relative addressing for eligible two- or three-input SIMD buffer loops starting at 64 KiB. The guarded loop shares a byte index across the buffers and keeps the existing schedule for short buffers and overlap that could affect later reads. Set `AS_SIMD_END_INDEX=0` to select the previous ARM64 Wago profile. [Buffer addressing benchmarks](corpora/buffer-addressing).

The ARM64 Wago speed profile also selects an eight-vector pipeline for eligible binary residual, average, and bitwise maps when the destination starts far enough inside an input. At 1 MiB the six-program overlap fixture gained 10–22% over the prior profile. Set `AS_SIMD_GROUPED_FORWARD_OVERLAP=0` to disable the selection. [Overlap benchmarks and reproduction](corpora/overlap-streams).

On ARM64, the V8, JavaScriptCore, and Wago profiles interleave independent SIMD blocks in eligible loops with alternating register-only rounds. The transform checks memory bounds and aliasing before doing work out of block order. At 1 MiB, ChaCha20 reached 1.48–1.49× the previous profile on V8 and JavaScriptCore and 2.00× on Wago, within 1% of the handwritten schedule. [ChaCha20 benchmarks](corpora/chacha20).

The ARM64 V8 and JavaScriptCore speed profiles also interleave four-block SIMD ChaCha20 with packed GP Poly1305 in the recognized ChainSafe implementation. At 64 KiB, authenticated encryption reached 1.42× and 1.49× the matched serial kernel, respectively. ARM64 Wago selects the interleaved schedule and bulk staging when both stage optimizations and bulk memory are enabled. [Complete ChaCha20-Poly1305 results](corpora/chacha20-poly1305).

The ARM64 V8, JavaScriptCore, and Wago profiles batch eligible halfword mask counts into four SIMD accumulators. On AMD64, V8 selects the same schedule for counted halfword loops and Wago selects it for single halfword counts. Set `AS_SIMD_BATCH_AFFINE=0` to isolate the effect. [Text count benchmarks](corpora/affine-counts).

At `-O3` on x64, the transform folds two signed SIMD bounds on one vector into a wrapping bias and one comparison. Set `AS_SIMD_VECTOR_RANGES=0` to compare against the separate bounds. [PCM16 measurements and reproduction](corpora/mask-helpers#bounded-pcm16-levels).

With `-O3`, the ARM64 V8, JavaScriptCore, and Wago profiles and the AMD64 V8 and JavaScriptCore profiles recognize the verified utf-as length implementation and keep sizing UTF-16 in SIMD across valid surrogate pairs at vector boundaries. AMD64 JavaScriptCore keeps seam handling in a separate Wasm function to limit overhead on the ASCII path. Set `AS_SIMD_UTF16_LENGTH=0` to restore the previous profile. [Complete-document sizing benchmarks](corpora/utf-length/groups).

The ARM64 V8 and JavaScriptCore profiles use packed escape parity and bracket counts in the recognized json-as structural scanner at `-O3`. V8 also uses a shorter SIMD tail for small input spans. At the same optimization level with Wasm SIMD disabled, the transform lowers that SIMD scanner to allocation-free packed integer words. Set `AS_SIMD_JSON_STRUCTURAL=0` to restore the previous lowering. [Structural scan benchmarks](corpora/json-as/structural).

On x64 V8 and Wago, the transform batches recognized blake-as inputs in two- or four-chunk groups and builds the root directly. On ARM64 V8 and Wago, it starts batching when a fourth chunk is available. The fourth chunk may be partial on both architectures. Set `AS_SIMD_BLAKE_BATCH=0` to disable batching. On x64 JavaScriptCore, the transform vectorizes the recognized blake-as single-block compression and two-chunk tail. Set `AS_SIMD_BLAKE_COLUMNS=0` to disable this rule. [BLAKE3 hash rates and reproduction](corpora/blake3/columns).

On ARM64, the V8 and JavaScriptCore profiles use mixed SIMD and GP registers for long runs of supplementary characters in the recognized utf-as decoder. Set `AS_SIMD_UTF_SUPPLEMENTARY=0` to disable it or `fused` to compare the earlier SIMD-only schedule. [UTF-8 decoder throughput and source requirements](corpora/utf-as/widen-loads#packing-with-simd-and-gp-registers).

The ARM64 Wago speed profile uses SIMD dot products to decode supplementary UTF-8 and batches surrogate pairs when encoding UTF-16. Set `AS_SIMD_UTF_SUPPLEMENTARY=0` and `AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=0` to isolate the previous profile. [Batched Wago results](utf-as-v-simdutf.md#wago).

The ARM64 Wago speed profile also packs runs of three-byte BMP characters that start at the UTF-16 input boundary. Set `AS_SIMD_UTF_ENCODE_BMP=0` to disable the specialization. [Throughput and reproduction](utf-as-v-simdutf.md#grouped-three-byte-bmp-encoding).

The ARM64 JavaScriptCore speed profile also chooses between SIMD and GP continuation masks in mixed-width windows. Set `AS_SIMD_UTF_CONTINUATION=0` to isolate the previous profile. [Whole-document measurements](corpora/utf-as/fixed-width#continuation-masks-in-mixed-width-documents).

The SIMD optimizer can accumulate byte-mask counts across 128 vectors before reducing them. Set `AS_SIMD_BATCH_SINGLE=0` to isolate the prior schedule. [Scanner benchmarks and build instructions](corpora/batch-single).

With Wasm SIMD disabled, the ARM64 speed profiles reuse partial extrema across iterations of supported horizontal filters. Seven-tap byte and signed halfword filters reached 1.72–2.18× the prior SWAR schedule at 1 MiB. Set `AS_SIMD_WORD_WINDOWS=0` to isolate the rule. [Filter sources, handwritten comparisons, and timing samples](corpora/byte-windows#streaming-packed-extrema-without-wasm-simd).

The ARM64 SIMD-free speed profiles also group signed saturating audio operations across two vectors. At 1 MiB, 16-bit tone mixing gained 34–40% on JavaScriptCore and V8 and 10% on Wago over the prior SWAR schedule. Set `AS_SIMD_WORD_SAT_STREAM=0` to isolate the rule. [Audio fixtures, comparisons, and timing samples](corpora/saturating-mix/packed#grouping-packed-saturation-across-iterations).

The x64 SIMD-free speed profiles schedule unsigned byte and halfword saturation in eligible cursor and indexed loops. At 1 MiB, the geometric-mean gain across four kernels ranged from 13% to 55% over the prior SWAR lowering, depending on the runtime and alignment. Set `AS_SIMD_WORD_UNSIGNED_SAT_STREAM=0` to isolate the rule. [Fixtures, raw samples, and build commands](corpora/saturating-mix/packed#unsigned-byte-and-halfword-streams).

SIMD and SIMD-free builds can fold constant saturating offsets into an ordered
comparison. Wago's four image and PCM mask kernels reached 1.59–1.63× plain SIMD
at 1 MiB on ARM64. [Threshold fixtures and timing samples](corpora/lane-clamp/saturated-threshold.md).

The ARM64 speed profiles keep horizontal integer minima and maxima in SIMD lanes across a whole scan. At 1 MiB, the automatic byte luminance maximum reached 26.37× plain SIMD on V8, 19.27× on JavaScriptCore, and 11.09× on Wago. Set `AS_SIMD_HORIZONTAL_EXTREMA=0` to isolate the rule. [Depth, PCM, and luminance sources and comparisons](corpora/horizontal-extrema).

The ARM64 SIMD-free profiles use packed GP extrema for 8- and 16-bit lanes and scalar extrema for 32-bit lanes. At 1 MiB the three scans gained 30–57× over the preceding fallback and 1.74–3.75× over handwritten GP code. Set `AS_SIMD_WORD_HORIZONTAL_EXTREMA=0` to isolate the rule. [SIMD-free comparisons and reproduction](corpora/horizontal-extrema#simd-free-reductions-in-gp-registers).
