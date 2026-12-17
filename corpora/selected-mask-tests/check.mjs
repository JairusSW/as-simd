import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [root, arch] = process.argv.slice(2);
const checks = {
  opaqueGroups(view, i) {
    return [3, 7, 11, 15].every(lane => view.getUint8(i + lane) === 255);
  },
  activeLeft(view, i) {
    return [0, 4, 8, 12].some(lane => view.getInt16(i + lane, true) > 16384);
  },
  matchingStatus(view, i) {
    return view.getInt32(i, true) < 0 && view.getInt32(i + 8, true) >= 0;
  },
  cleanMetadata(view, i) {
    return view.getBigInt64(i + 8, true) >= 0;
  },
};

for (const engine of ["v8", "jsc", "wago"]) {
  const dir = join(root, engine);
  const control = readFileSync(join(dir, "control.wat"), "utf8");
  const optimized = readFileSync(join(dir, "auto.wat"), "utf8");
  for (const lanes of ["i8x16", "i16x8", "i32x4", "i64x2"]) {
    const gather = lanes + ".bitmask";
    assert.ok(control.includes(gather), engine + " control retains " + gather);
    assert.ok(!optimized.includes(gather), engine + " optimized away " + gather);
  }
  assert.ok(optimized.includes("v128.any_true"), engine + " vector boolean test");
  const deployed = readFileSync(join(dir, "default.wat"), "utf8");
  if (arch === "x64" || engine === "jsc") {
    const body = (code, kernel) => code.split("\n (func $corpora/selected-mask-tests/streams/" + kernel + " ")[1].split("\n )")[0];
    for (const kernel of Object.keys(checks)) {
      const useRule = arch === "x64" ? kernel === "activeLeft" : kernel !== "cleanMetadata";
      assert.equal(body(deployed, kernel), body(useRule ? optimized : control, kernel), kernel);
    }
  } else {
    assert.equal(deployed, optimized, engine + " default schedule");
  }
  for (const variant of ["plain", "control", "hand", "auto", "default"]) {
    const path = join(dir, variant + ".wasm");
    const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(path), {
      env: { abort() { throw new Error("unexpected AssemblyScript abort"); } },
    });
    const view = new DataView(exports.memory.buffer);
    const end = view.byteLength;
    const ptr = end - 8192;
    const data = new Uint8Array(view.buffer, ptr);
    let seed = 12219;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      data[i] = (i & 32) ? 255 : seed >>> 24;
    }
    for (const [kernel, oracle] of Object.entries(checks)) {
      const run = exports[kernel];
      for (const phase of [0, 1, 3, 7, 15]) {
        for (const blocks of [0, 1, 2, 7, 31, 127, 511]) {
          let expected = 0;
          for (let i = 0; i < blocks; i++) expected += Number(oracle(view, ptr + phase + i * 16));
          assert.equal(run(0, ptr + phase, 0, blocks), expected, [engine, variant, kernel, phase, blocks].join("/"));
        }
      }
      assert.equal(run(0, end, 0, 0), 0, kernel);
      assert.throws(() => run(0, end - 15, 0, 1), WebAssembly.RuntimeError, kernel);
    }
  }
}
console.log("Selected lane tests matched independent scalar oracles and kept whole-vector load traps.");
