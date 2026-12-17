import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/transform-tests/relaxed";
mkdirSync(out, { recursive: true });
const cases = [];
function add(name, generic, typed, args, expected) {
  cases.push({ name, generic, typed, args, expected });
}
add(
  "swizzle",
  "v128.relaxed_swizzle",
  "i8x16.relaxed_swizzle",
  "a,b",
  "i8x16.swizzle(a,b)",
);
for (const [lanes, type] of [
  ["i8x16", "i8"],
  ["i16x8", "i16"],
  ["i32x4", "i32"],
  ["i64x2", "i64"],
]) {
  add(
    type + "select",
    `v128.relaxed_laneselect<${type}>`,
    lanes + ".relaxed_laneselect",
    "a,b,c",
    "v128.bitselect(a,b,c)",
  );
}
for (const [lanes, type] of [
  ["f32x4", "f32"],
  ["f64x2", "f64"],
]) {
  for (const operation of ["madd", "nmadd", "min", "max"]) {
    const product = `${lanes}.mul(a,b)`;
    const expected =
      operation === "madd"
        ? `${lanes}.add(${product},c)`
        : operation === "nmadd"
          ? `${lanes}.add(${lanes}.neg(${product}),c)`
          : `${lanes}.${operation}(a,b)`;
    add(
      type + operation,
      `v128.relaxed_${operation}<${type}>`,
      lanes + ".relaxed_" + operation,
      operation.endsWith("add") ? "a,b,c" : "a,b",
      expected,
    );
  }
}
for (const [suffix, type] of [
  ["s", "i32"],
  ["u", "u32"],
]) {
  add(
    type + "fromF32",
    `v128.relaxed_trunc<${type}>`,
    "i32x4.relaxed_trunc_f32x4_" + suffix,
    "a",
    "i32x4.trunc_sat_f32x4_" + suffix + "(a)",
  );
  add(
    type + "fromF64",
    `v128.relaxed_trunc_zero<${type}>`,
    "i32x4.relaxed_trunc_f64x2_" + suffix + "_zero",
    "a",
    "i32x4.trunc_sat_f64x2_" + suffix + "_zero(a)",
  );
}
add(
  "q15",
  "v128.relaxed_q15mulr<i16>",
  "i16x8.relaxed_q15mulr_s",
  "a,b",
  "i16x8.q15mulr_sat_s(a,b)",
);
add("dot", "v128.relaxed_dot<i16>", "i16x8.relaxed_dot_i8x16_i7x16_s", "a,b");
add(
  "dotAdd",
  "v128.relaxed_dot_add<i32>",
  "i32x4.relaxed_dot_i8x16_i7x16_add_s",
  "a,b,c",
);

const fixture = out + "/input.ts";
const params = "dst: usize, src: usize";
const loads =
  "const a = v128.load(src), b = v128.load(src + 16), c = v128.load(src + 32);";
writeFileSync(
  fixture,
  cases
    .flatMap(({ name, generic, typed, args, expected }) => {
      const fn = (
        suffix,
        expression,
      ) => `export function ${name}${suffix}(${params}): void {
    ${loads}
    v128.store(dst, ${expression});
  }`;
      return [
        fn("Generic", `${generic}(${args})`),
        fn("Typed", `${typed}(${args})`),
        ...(expected ? [fn("Reference", expected)] : []),
      ];
    })
    .join("\n") +
    `
  export function shadow(): i32 {
    const i8x16 = new Custom();
    return i8x16.relaxed_swizzle(42);
  }
  class Custom { relaxed_swizzle(value: i32): i32 { return value; } }
  function trapAbort(message: string | null, file: string | null, line: u32, column: u32): void {
    unreachable();
  }
  export function feature(): bool { return ASC_FEATURE_RELAXED_SIMD; }
  const scratch = new ArrayBuffer(80);
  export function storage(): usize { return changetype<usize>(scratch); }
  let order = 0;
  function input(index: i32): v128 {
    order = order * 10 + index;
    return f32x4.splat(<f32>index);
  }
  export function check(): void {
    const a = i8x16.splat(-128), b = i8x16.splat(-128);
    const result = i32x4.relaxed_dot_i8x16_i7x16_add_s(a, b, i32x4.splat(-42));
    if (i32x4.extract_lane(result, 3) != 65494) unreachable();
    order = 0;
    const x = f32x4.relaxed_nmadd(input(1), input(2), input(3));
    if (f32x4.extract_lane(x, 0) != 1 || order != 123) unreachable();
    const z = f32x4.relaxed_nmadd(f32x4.splat(1), f32x4.splat(0), f32x4.splat(-0.0));
    if (i32x4.extract_lane(z, 0) != i32.MIN_VALUE) unreachable();
  }
`,
);

const asc = "node_modules/.bin/asc";
const common = [
  fixture,
  "--config",
  "none",
  "--runtime",
  "stub",
  "-O3",
  "--use",
  `abort=${out}/input/trapAbort`,
];
function compile(mode, features, profile) {
  const wasm = out + "/" + mode + ".wasm";
  const wat = out + "/" + mode + ".wat";
  execFileSync(
    asc,
    [
      ...common,
      "--transform",
      "./transform",
      ...features,
      "-o",
      wasm,
      "-t",
      wat,
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        AS_SIMD_TARGET: "portable",
        AS_SIMD_ENGINE: "",
        AS_SIMD_OPTIMIZE: "1",
        AS_SIMD_AUTO_INJECT: "1",
        AS_SIMD_V128_FALLBACK: "1",
        ...profile,
      },
    },
  );
  return { bytes: readFileSync(wasm), text: readFileSync(wat, "utf8") };
}
const strictFeatures = ["--enable", "simd"];
const withoutTransform = spawnSync(
  asc,
  [...common, ...strictFeatures, "--noEmit"],
  { encoding: "utf8" },
);
assert.equal(withoutTransform.status, 1);
assert.match(withoutTransform.stderr, /Feature 'relaxed-simd' is not enabled/);

const strict = compile("strict", strictFeatures);
const x64v8 = compile("x64-v8", strictFeatures, {
  AS_SIMD_TARGET: "x64",
  AS_SIMD_ENGINE: "v8",
});
const x64jsc = compile("x64-jsc", strictFeatures, {
  AS_SIMD_TARGET: "x64",
  AS_SIMD_ENGINE: "jsc",
});
const x64wago = compile("x64-wago", strictFeatures, {
  AS_SIMD_TARGET: "x64",
  AS_SIMD_ENGINE: "wago",
});
const swar = compile("swar", []);
const relaxed = compile("native", [
  ...strictFeatures,
  "--enable",
  "relaxed-simd",
]);
const relaxedOpcode = /\b(?:i8x16|i16x8|i32x4|i64x2|f32x4|f64x2)\.relaxed_/;
assert.match(relaxed.text, relaxedOpcode);
assert.doesNotMatch(strict.text, relaxedOpcode);
assert.match(strict.text, /i16x8\.extmul_low_i8x16_s/);
assert.match(x64v8.text, /i32x4\.dot_i16x8_s/);
assert.match(x64v8.text, /i16x8\.shr_s/);
assert.match(x64jsc.text, /i32x4\.dot_i16x8_s/);
assert.match(x64jsc.text, /i16x8\.extend_high_i8x16_s/);
assert.match(x64wago.text, /i32x4\.dot_i16x8_s/);
assert.match(x64wago.text, /i16x8\.shr_s/);
assert.doesNotMatch(
  swar.text,
  /^\s*(?:v128|i8x16|i16x8|i32x4|i64x2|f32x4|f64x2)\./m,
);
assert.doesNotMatch(swar.text, /\sv128[\s)]/);

for (const { bytes } of [strict, x64v8, x64jsc, x64wago, swar]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(bytes);
  assert.equal(api.shadow(), 42);
  assert.equal(api.feature(), 0);
  api.check();
  const src = api.storage();
  let view = new DataView(api.memory.buffer);
  const output = src + 48;
  const read = (offset) =>
    Buffer.from(new Uint8Array(api.memory.buffer, offset, 16));
  view.setBigUint64(src, 0x1111111111111111n, true);
  view.setBigUint64(src + 16, 0x2222222222222222n, true);
  view.setBigUint64(src + 32, 0x8080808080808001n, true);
  for (const type of ["i8", "i16", "i32", "i64"]) {
    api[type + "selectTyped"](output, src);
    assert.equal(view.getBigUint64(output, true), 0x2222222222222223n);
  }
  for (const { name, expected } of cases) {
    for (let trial = 0; trial < 41; trial++) {
      view = new DataView(api.memory.buffer);
      for (let j = 0; j < 48; j++)
        view.setUint8(src + j, (trial * 101 + j * 157) & 255);
      if (name.endsWith("select")) {
        for (let j = 0; j < 16; j++)
          view.setUint8(src + 32 + j, trial % 2 === 0 ? 255 : 0);
      } else if (name.startsWith("f32") || name.startsWith("f64")) {
        const wide = name.startsWith("f64");
        const step = wide ? 8 : 4;
        for (let j = 0; j < 48; j += step) {
          const value = (((j * 29 + 11 * trial) % 127) - 64) / 11;
          if (wide) view.setFloat64(src + j, value, true);
          else view.setFloat32(src + j, value, true);
        }
      }
      api[name + "Typed"](output, src);
      api[name + "Generic"](output + 16, src);
      view = new DataView(api.memory.buffer);
      assert.deepEqual(read(output), read(output + 16), name + " spellings");
      if (expected) {
        api[name + "Reference"](output + 16, src);
      } else {
        const group = name === "dot" ? 2 : 4;
        for (let i = 0; i < 16; i += group) {
          let sum = 0;
          for (let j = i; j < i + group; j++)
            sum += view.getInt8(src + j) * view.getInt8(src + 16 + j);
          if (group === 2) view.setInt16(output + 16 + i, sum, true);
          else
            view.setInt32(
              output + 16 + i,
              sum + view.getInt32(src + 32 + i, true),
              true,
            );
        }
      }
      assert.deepEqual(
        read(output),
        read(output + 16),
        `${name} trial ${trial}`,
      );
    }
  }
}
console.log("Relaxed SIMD intrinsic fallbacks passed");
