import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const output = "build/portable-lane-tests";
mkdirSync(output, { recursive: true });
const stdlib = readFileSync(
  "node_modules/assemblyscript/std/assembly/index.d.ts",
  "utf8",
);
const functions = [];
for (const ns of ["i8x16", "i16x8", "i32x4", "i64x2", "f32x4", "f64x2"]) {
  const body = stdlib
    .split("declare namespace " + ns + " {")[1]
    .split("\n}")[0];
  for (const [, op, params, returns] of body.matchAll(
    /export function (\w+)\(([^)]*)\): (\w+);/g,
  )) {
    let vec = 0;
    const args = params
      .trim()
      .split(/,\s*/)
      .filter(Boolean)
      .map((arg, i) => {
        const [param, type] = arg.trim().split(/:\s*/);
        if (type === "v128") return "v128.load(p, " + vec++ * 16 + ")";
        if (op === "splat") return "3";
        if (param === "idx") return "1";
        if (op === "shuffle")
          return String((i * 3) % (2 * Number(ns.split("x")[1])));
        return "3 as " + type;
      });
    const call = ns + "." + op + "(" + args.join(",") + ")";
    const statement =
      returns === "v128"
        ? "v128.store(p+48," + call + ")"
        : "store<" + returns + ">(p+48," + call + ")";
    functions.push(
      "export function " +
        ns +
        "_" +
        op +
        "(p:usize):void { " +
        statement +
        "; }",
    );
  }
}
for (const width of [8, 16, 32, 64]) {
  const type = "u" + width;
  const value = "v128.load(p)";
  const rhs = "v128.load(p, 16)";
  const ops = [
    ["abs", value], ["neg", value], ["add", `${value}, ${rhs}`], ["sub", `${value}, ${rhs}`],
    ["eq", `${value}, ${rhs}`], ["ne", `${value}, ${rhs}`],
    ["splat", width === 64 ? "0x8000000000000001" : String(2 ** (width - 1) + 1)],
    width === 8 ? ["popcnt", value] : ["mul", `${value}, ${rhs}`],
  ];
  for (const [op, args] of ops)
    functions.push(`export function ${type}_${op}(p: usize): void { v128.store(p + 48, v128.${op}<${type}>(${args})); }`);
}
functions.push(`export function trappingUnsignedAbs(p: usize): void {
  v128.store(p + 48, v128.abs<u64>(v128.load(p, 64)));
}`);
const fixture = output + "/fixture.ts";
writeFileSync(fixture, functions.join("\n"));
const variants = [];
for (const [name, flags] of [
  ["native", ["--enable", "simd", "--enable", "relaxed-simd"]],
  ["fallback-plain", ["--transform", "./transform", "--exportRuntime"]],
  ["fallback", ["--transform", "./transform", "--exportRuntime"]],
]) {
  const wasm = output + "/" + name + ".wasm";
  execFileSync(
    "node_modules/.bin/asc",
    [fixture, "--config", "none", ...flags, "-O3", "-o", wasm],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        AS_SIMD_WORD_EXPRESSIONS: name === "fallback-plain" ? "0" : "1",
      },
    },
  );
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  variants.push({
    api,
    ptr: api.__new ? api.__pin(api.__new(64, 1)) : api.memory.grow(1) * 65536,
  });
}
for (const name of Object.keys(variants[0].api).filter((n) => n !== "memory" && n !== "trappingUnsignedAbs")) {
  for (let seed = 0; seed < 9; seed++) {
    const results = variants.map(({ api, ptr }) => {
      const bytes = new Uint8Array(api.memory.buffer, ptr, 64);
      for (let i = 0; i < 48; i++) bytes[i] = i * 73 + seed * 29;
      if (/^u(8|16|32|64)_(eq|ne)$/.test(name) && seed % 2) bytes.copyWithin(16, 0, 8);
      // Use the deterministic domain for relaxed instructions: finite exact
      // floats, canonical lane masks, in-range shuffle and signed-dot operands.
      if (name.includes("_relaxed_")) {
        if (name.startsWith("f32") || name.includes("trunc_f32")) {
          const lanes = new Float32Array(bytes.buffer, ptr, 12);
          for (let i = 0; i < lanes.length; i++)
            lanes[i] = 1 + ((i + seed) % 5);
        } else if (name.startsWith("f64") || name.includes("trunc_f64")) {
          const lanes = new Float64Array(bytes.buffer, ptr, 6);
          for (let i = 0; i < lanes.length; i++)
            lanes[i] = 1 + ((i + seed) % 5);
        } else {
          for (let i = 0; i < 48; i++) bytes[i] = (i + seed) % 16;
          if (name.includes("laneselect"))
            bytes.fill(seed % 2 ? 255 : 0, 32, 48);
        }
      }
      bytes.fill(0, 48);
      api[name](ptr);
      return Buffer.from(api.memory.buffer, ptr + 48, 16).toString("hex");
    });
    for (const result of results.slice(1))
      assert.equal(result, results[0], name + " seed " + seed);
    if (/^u(8|16|32|64)_abs$/.test(name)) {
      const { api, ptr } = variants[0];
      assert.equal(results[0], Buffer.from(api.memory.buffer, ptr, 16).toString("hex"), name);
    }
  }
}
for (const { api } of variants) {
  api.memory.grow(1);
  const end = api.memory.buffer.byteLength;
  const outputBytes = new Uint8Array(api.memory.buffer, end - 16, 16);
  outputBytes.fill(91);
  assert.throws(() => api.trappingUnsignedAbs(end - 64), WebAssembly.RuntimeError);
  assert.ok(outputBytes.every(byte => byte === 91));
}
console.log(
  functions.length +
    " named and generic lane operations matched native SIMD",
);
