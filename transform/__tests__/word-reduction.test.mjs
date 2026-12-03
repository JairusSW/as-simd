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
