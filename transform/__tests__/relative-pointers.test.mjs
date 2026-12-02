import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/relative-pointers-tests";
mkdirSync(out, { recursive: true });
const variants = [];
for (const mode of ["plain", "relative"]) {
  const path = out + "/" + mode + ".wasm";
  execFileSync(
    "node_modules/.bin/asc",
    [
      "transform/__tests__/relative-pointers.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      ...(mode === "plain" ? [] : ["--transform", "./transform"]),
      "-o",
      path,
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_TARGET: "x64",
        AS_SIMD_RELATIVE_POINTERS: "1",
      },
    },
  );
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(path));
  api.memory.grow(1);
  variants.push(api);
}
const input = Uint8Array.from({ length: 65536 }, (_, i) => i * 39 + (i >>> 4));
for (const count of [0, 1, 3, 4, 5, 8, 13, 64]) {
  for (const [dst, a, b] of [
    [19, 500, 200],
    [500, 200, 19],
    [19, 19, 19],
    [21, 19, 20],
    [65465, 13, 400],
    [400, 65465, 13],
    [400, 13, 65465],
    [0xffffffff, 19, 500],
  ]) {
    const observed = variants.map((api) => {
      const bytes = new Uint8Array(api.memory.buffer);
      bytes.set(input);
      let result;
      try {
        result = api.xorRows(dst, a, b, count);
      } catch (error) {
        if (!(error instanceof WebAssembly.RuntimeError)) throw error;
        result = "trap";
      }
      return [result, Buffer.from(bytes)];
    });
    assert.deepEqual(observed[0], observed[1], [dst, a, b, count].join(","));
  }
}
console.log(
  "Relative input pointers matched live outputs, overlapping writes and trapping spans.",
);
