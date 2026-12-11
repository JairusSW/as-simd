import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-reduction-tests";
mkdirSync(dir, { recursive: true });
const patterns = [];
for (const [ns, methods] of [
  ["i8x16", ["extract_lane_u", "extract_lane_s"]],
  ["i16x8", ["extract_lane_u", "extract_lane_s"]],
  ["i32x4", ["extract_lane"]],
]) {
  const count = Number(ns.split("x")[1]);
  for (const method of methods)
    for (const op of ["|", "&", "^"])
      for (const type of ["u32", "i32"]) {
        const lanes = Array.from({ length: count }, (_, i) => (i * 3) % count);
        const terms = lanes.map(
          (index) => type + "(" + ns + "." + method + "(v," + index + "))",
        );
        const name = ns + "." + method;
        const lane =
          (method.endsWith("_u") ? "u" : "i") + ns.slice(1).split("x")[0];
        const expr = terms.join(op);
        patterns.push(
          { type, expr },
          {
            type,
            expr: expr.replaceAll(name, "v128.extract_lane<" + lane + ">"),
          },
        );
        if (lane === "i32")
          patterns.push({
            type,
            expr: expr.replaceAll(name, "v128.extract_lane<u32>"),
          });
      }
}
// Partial, repeated and mixed-variable reductions must preserve the lane choices.
patterns.push(
  {
    type: "u32",
    expr: "u32(i16x8.extract_lane_u(v,1)) ^ u32(i16x8.extract_lane_u(v,1))",
  },
  {
    type: "i32",
    expr: "i32x4.extract_lane(v,0) | i32x4.extract_lane(w,1) | i32x4.extract_lane(v,2) | i32x4.extract_lane(v,3)",
  },
);
writeFileSync(
  dir + "/suite.ts",
  "const buffer = memory.data(96); export function space(): usize { return buffer; }\n" +
    patterns
      .map(
        (
          { type, expr },
          i,
        ) => `@inline function fold${i}(v:v128,w:v128):${type}{return ${expr};}
export function f${i}(p:usize):${type}{return fold${i}(v128.load(p),v128.load(p+16));}`,
      )
      .join("\n"),
);
const compilers = [
  ["--enable", "simd"],
  ["--disable", "simd", "--transform", "./transform"],
];
const apis = [];
for (const [i, flags] of compilers.entries()) {
  const output = dir + "/" + i;
  execFileSync("node_modules/.bin/asc", [
    dir + "/suite.ts",
    "--config",
    "none",
    "--runtime",
    "stub",
    "-O3",
    ...flags,
    "-o",
    output + ".wasm",
    "-t",
    output + ".wat",
  ]);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(output + ".wasm"), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  apis.push({ api, ptr: api.space() + 1 });
}
const wat = readFileSync(dir + "/1.wat", "utf8");
assert.match(wat, /i64\.shr_u/);
for (let seed = 0; seed < 50; seed++) {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) =>
    seed === 0
      ? 255
      : seed === 1
        ? 128
        : ((i * 151 + seed * 29) ^ (i * seed * 19)) & 255,
  );
  for (const { api, ptr } of apis)
    new Uint8Array(api.memory.buffer, ptr, 32).set(bytes);
  for (const [i, p] of patterns.entries()) {
    const [a, b] = apis.map(({ api, ptr }) => api["f" + i](ptr));
    assert.equal(b, a, JSON.stringify(p));
  }
}
console.log(
  "Verified signed and unsigned packed lane reductions against native SIMD on 50 inputs.",
);

const { default: b } = await import("assemblyscript/binaryen");
const { optimizeSwarExpressions } = await import("../lib/swar.js");
const m = new b.Module();
const top = () => m.i64.const(-0x7f7f7f7f7f7f7f80n);
const low = () => m.i64.const(0x7f7f7f7f7f7f7f7fn);
const read = index => m.local.get(index, b.i64);
const nonzeroBits = (a, z, sumFirst) => {
  const sum = m.i64.add(m.i64.and(a, low()), low());
  return sumFirst ? m.i64.or(sum, z) : m.i64.or(z, sum);
};
const nonzero = (a, z, sumFirst) => m.i64.and(nonzeroBits(a, z, sumFirst), top());
const exact = i => m.i64.xor(nonzero(read(i), read(i), true), top());
m.addFunction("masked", b.i64, b.i64, [], exact(0));
m.addFunction("either", b.createType([b.i64, b.i64]), b.i32, [],
  m.i64.ne(m.i64.or(exact(0), exact(1)), m.i64.const(0)));
const invert = i => m.i64.xor(nonzeroBits(read(i), read(i), true), m.i64.const(-1n));
m.addFunction("factored", b.createType([b.i64, b.i64]), b.i32, [],
  m.i64.ne(m.i64.and(m.i64.or(invert(0), invert(1)), top()), m.i64.const(0)));
m.addFunction("partial", b.i64, b.i32, [],
  m.i64.ne(m.i64.and(exact(0), m.i64.const(0x8000n)), m.i64.const(0)));
m.addFunction("earlyRead", b.createType([b.i64, b.i64]), b.i32, [],
  m.i64.eqz(nonzero(m.local.tee(0, read(1), b.i64), read(0), false)));
m.addFunction("afterWrite", b.createType([b.i64, b.i64]), b.i32, [],
  m.i64.eqz(nonzero(m.local.tee(0, read(1), b.i64), read(0), true)));
for (const name of ["masked", "either", "factored", "partial", "earlyRead", "afterWrite"])
  m.addFunctionExport(name, name);
const original = m.emitBinary();
const saved = process.env.AS_SIMD_SWAR_BOOLEAN_ZERO;
process.env.AS_SIMD_SWAR_BOOLEAN_ZERO = "1";
try {
  const { rewrites } = optimizeSwarExpressions(m);
  assert.ok(rewrites >= 3);
} finally {
  if (saved === undefined) delete process.env.AS_SIMD_SWAR_BOOLEAN_ZERO;
  else process.env.AS_SIMD_SWAR_BOOLEAN_ZERO = saved;
}
assert.ok(m.validate());
assert.match(b.emitText(b.getFunctionInfo(m.getFunction("either")).body), /i64\.sub/);
assert.match(b.emitText(b.getFunctionInfo(m.getFunction("factored")).body), /i64\.sub/);
for (const name of ["masked", "partial"])
  assert.doesNotMatch(b.emitText(b.getFunctionInfo(m.getFunction(name)).body), /i64\.sub/);
const base = new WebAssembly.Instance(new WebAssembly.Module(original)).exports;
const optimized = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
m.dispose();
const high = 0x8080808080808080n;
assert.equal(optimized.earlyRead(high, 0n), 0);
assert.equal(optimized.afterWrite(high, 0n), 1);
for (let i = 0; i < 65536; i++) {
  const a = BigInt(i) | 0x0101010101010000n;
  const c = BigInt(65535 - i) | 0x0101010101010000n;
  assert.equal(optimized.masked(a), base.masked(a));
  assert.equal(optimized.either(a, c), base.either(a, c));
  assert.equal(optimized.factored(a, c), base.factored(a, c));
  assert.equal(optimized.partial(a), base.partial(a));
}
console.log("Boolean zero detection preserved published lane bits and local assignment order.");
