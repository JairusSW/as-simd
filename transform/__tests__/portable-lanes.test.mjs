import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const output = "build/portable-lane-tests";
mkdirSync(output, { recursive: true });
const stdlib = readFileSync(
  "node_modules/assemblyscript/std/assembly/builtins.ts",
  "utf8",
);
const functions = [];
for (const ns of ["i8x16", "i16x8", "i32x4", "i64x2", "f32x4", "f64x2"]) {
  const body = stdlib.split("export namespace " + ns + " {")[1].split("\n}")[0];
  for (const [, op, params, returns] of body.matchAll(
    /export declare function (\w+)\(([^)]*)\): (\w+);/g,
  )) {
    if (op.startsWith("relaxed_")) continue;
    let vec = 0;
    const args = params
      .trim()
      .split(/,\s*/)
      .filter(Boolean)
      .map((arg, i) => {
        const [param, type] = arg.trim().split(/:\s*/);
        if (type === "v128") return "v128.load(p, " + vec++ * 16 + ")";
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
const fixture = output + "/fixture.ts";
writeFileSync(fixture, functions.join("\n"));
const variants = [];
for (const [name, flags] of [
  ["native", ["--enable", "simd"]],
  ["fallback", ["--transform", "./transform"]],
]) {
  const wasm = output + "/" + name + ".wasm";
  execFileSync(
    "node_modules/.bin/asc",
    [fixture, "--config", "none", ...flags, "-O3", "-o", wasm],
    { stdio: "inherit" },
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
  variants.push({ api, ptr: api.memory.grow(1) * 65536 });
}
for (const name of Object.keys(variants[0].api).filter((n) => n !== "memory")) {
  for (let seed = 0; seed < 9; seed++) {
    const results = variants.map(({ api, ptr }) => {
      const bytes = new Uint8Array(api.memory.buffer, ptr, 64);
      for (let i = 0; i < 48; i++) bytes[i] = i * 73 + seed * 29;
      bytes.fill(0, 48);
      api[name](ptr);
      return Buffer.from(api.memory.buffer, ptr + 48, 16).toString("hex");
    });
    assert.equal(results[0], results[1], name + " seed " + seed);
  }
}
console.log(functions.length + " standard lane intrinsics matched native SIMD");
