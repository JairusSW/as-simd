import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [build] = process.argv.slice(2);
assert.ok(build, "Pass the AMD64 rounding-grid build directory.");
const encoders = ["fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode"];
const multiply = {
  v8: new Set(["e3m2Encode", "e4m3Encode"]),
  jsc: new Set(["e4m3Encode", "e5m2Encode"]),
  wago: new Set(["e3m2Encode", "e4m3Encode", "e5m2Encode"]),
};
function bodies(engine, profile) {
  const module = b.readBinary(readFileSync(`${build}/${engine}/${profile}.wasm`));
  try {
    return new Map(encoders.map(name => {
      const { value } = b.getExportInfo(module.getExport(name));
      const { body, vars } = b.getFunctionInfo(module.getFunction(value));
      return [name, [vars, b.emitText(body)]];
    }));
  } finally {
    module.dispose();
  }
}

for (const [engine, useMultiply] of Object.entries(multiply)) {
  const schedules = { bits: bodies(engine, "cap-bits"), mul: bodies(engine, "cap-mul") };
  for (const [name, body] of bodies(engine, "default")) {
    assert.deepEqual(body, schedules[useMultiply.has(name) ? "mul" : "bits"].get(name), `${engine}/${name}`);
  }
}
console.log("All eighteen AMD64 encoder bodies match their selected measured schedules.");

if (process.argv[3] === "--modular") {
  const instances = [];
  for (const mode of [0, 1]) {
    const wasm = readFileSync(`${build}/modular-${mode}.wasm`);
    const module = b.readBinary(wasm);
    try {
      assert.equal((module.emitText().match(/i32x4\.sub/g) ?? []).length, 1 - mode);
    } finally {
      module.dispose();
    }
    instances.push(new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports);
  }

  const scratch = new DataView(new ArrayBuffer(4));
  const float = bits => {
    scratch.setUint32(0, bits, true);
    return scratch.getFloat32(0, true);
  };
  const bits = value => {
    scratch.setFloat32(0, value, true);
    return scratch.getUint32(0, true);
  };
  const blocks = 4096;
  const edges = [0, 0x80000000, 0x387fffff, 0x38800000, 0x38800001, 0x477fdfff, 0x477fe000,
    0x477fe001, 0x47800000, 0x7f800000, 0xff800000, 0x7f800001, 0x7fc12345];
  for (const api of instances) {
    const src = api.memory.grow(3) * 65536 + 1;
    const dst = src + 16 * blocks + 2;
    const view = new DataView(api.memory.buffer);
    for (let lane = 0; lane < blocks * 4; lane++)
      view.setUint32(src + lane * 4, edges[lane] ?? Math.imul(lane + 1, 0x9e3779b9), true);
    api.roundedSteps(dst, src, blocks);
    for (let lane = 0; lane < blocks * 4; lane++) {
      const magnitude = Math.min(view.getUint32(src + lane * 4, true) & 0x7fffffff, 0x47800000);
      const exponent = Math.max(magnitude, 0x38800000) & 0x7f800000;
      const grid = exponent + (13 << 23);
      const steps = (bits(float(magnitude) + float(grid)) - grid) & 4095;
      assert.equal(view.getUint32(dst + lane * 4, true), steps);
    }
    assert.throws(() => api.roundedSteps(dst, view.byteLength - 15, 1), WebAssembly.RuntimeError);
  }
  console.log("Ordinary AS SIMD drops one grid subtraction and matches the scalar oracle on 16,384 lanes.");
}
