import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
const dir = "build/range-loop-tests";
mkdirSync(dir, { recursive: true });
const cases = [
  ["gain", 0, 0],
  ["gain", 35, 2],
  ["gain", -192, 32],
  ["gain", -73, 86],
  ["gain", -2147483648, -2147483371],
  ["gain", 2147483400, 2147483610],
  ["addInclusive", 17, 3],
  ["addInclusive", 0, 0],
  ["addInclusive", 1, 12],
  ["addInclusive", 4294966800, 4294967200],
];
const variants = [];
for (const factor of [0, 2, 4, 8, 16]) {
  const prefix = dir + "/" + factor;
  execFileSync(
    "node_modules/.bin/asc",
    [
      "transform/__tests__/range-loop-fixture.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      ...(factor ? ["--transform", "./transform"] : []),
      "-o",
      prefix + ".wasm",
      "-t",
      prefix + ".wat",
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_UNROLL: "1",
        AS_SIMD_UNROLL_FACTOR: String(factor),
      },
    },
  );
  if (factor)
    assert.match(readFileSync(prefix + ".wat", "utf8"), /-as-simd-bulk/);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(prefix + ".wasm"));
  variants.push({ api, base: api.memory.grow(1) * 65536 });
}
for (const [fn, start, end] of cases) {
  const outputs = variants.map(({ api, base }) => {
    const memory = new Uint8Array(api.memory.buffer, base, 1024);
    for (let i = 0; i < memory.length; i++) memory[i] = i * 89;
    const index =
      fn === "gain"
        ? api.gain(base + 3, base, start, end)
        : api.addInclusive(base, start, end);
    return [index, memory.slice()];
  });
  for (const output of outputs.slice(1)) assert.deepEqual(output, outputs[0]);
}
console.log(
  "Range loops agree for signed and unsigned bounds, overlapping memory and all unroll factors.",
);
