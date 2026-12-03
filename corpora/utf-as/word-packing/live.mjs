import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
const dir = "build/corpora/utf-word-packing/";
mkdirSync(dir, { recursive: true });
const modules = [];
for (const mode of [0, 1]) {
  const base = dir + "live-" + mode;
  execFileSync(
    "node_modules/.bin/asc",
    [
      "corpora/utf-as/word-packing/live.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      "--transform",
      "./transform",
      "-o",
      base + ".wasm",
      "-t",
      base + ".wat",
    ],
    { env: { ...process.env, AS_SIMD_GP_PACKING: String(mode) } },
  );
  const wat = readFileSync(base + ".wat", "utf8");
  assert.equal(wat.includes("i8x16.shuffle"), Boolean(mode));
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(base + ".wasm"));
  api.memory.grow(1);
  modules.push(api);
}
let bits = 0xefe0110cc134f593n;
for (let i = 0; i < 200; i++) {
  const x = bits,
    y = (bits = BigInt.asUintN(
      64,
      bits * 6364136223846793005n + 1442695040888963407n,
    ));
  for (const dst of [3, 65524, 65528, 65532, 0xfffffffe])
    for (const name of ["widen", "narrow", "dependent"]) {
      const outputs = modules.map((api) => {
        const mem = new Uint8Array(api.memory.buffer);
        mem.fill(0xab, 0, 32);
        mem.fill(0xab, 65504);
        let ret;
        try {
          ret = api[name](dst, x, y);
        } catch (e) {
          assert.ok(e instanceof WebAssembly.RuntimeError);
          ret = "trap";
        }
        return [ret, mem.slice(0, 32), mem.slice(65504)];
      });
      assert.deepEqual(outputs[0], outputs[1]);
    }
}
console.log(
  "GP packing preserved live results and both partial-store trap boundaries.",
);
