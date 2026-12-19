import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import binaryen from "assemblyscript/binaryen";

const out = resolve("build/float-relocated-test");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
try {
  cpSync("assembly/float", out + "/float", { recursive: true });
  renameSync(out + "/float/dot.ts", out + "/float/packed-dot.ts");
  writeFileSync(out + "/original.ts",
    'export { dotFP4, dotFP4BlockQuarterUnits } from "../../assembly/float/dot";\n');
  writeFileSync(out + "/relocated.ts",
    'export { dotFP4, dotFP4BlockQuarterUnits } from "./float/packed-dot";\n');

  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
  const modules = new Map();
  for (const profile of ["original", "relocated", "disabled", "original-scalar", "relocated-scalar", "control-scalar"]) {
    const scalar = profile.endsWith("-scalar");
    const entry = profile.startsWith("relocated") ? "relocated" : "original";
    const wasm = out + "/" + profile + ".wasm";
    const build = spawnSync(resolve("node_modules/.bin/asc"), [out + "/" + entry + ".ts",
      "--config", "none", scalar ? "--disable" : "--enable", "simd", "-O3", "--exportRuntime",
      "--transform", resolve("transform"), "-o", wasm], { encoding: "utf8",
      env: { ...clean, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "wago",
        ...(profile === "disabled" && { AS_SIMD_FP4_BATCH: "0" }),
        ...(scalar && { AS_SIMD_FP4_TABLE: profile === "control-scalar" ? "0" : "sign-fold" }) } });
    assert.equal(build.status, 0, build.stderr);
    modules.set(profile, readFileSync(wasm));
  }

  function body(bytes, name) {
    const module = binaryen.readBinary(bytes);
    try {
      const exported = module.getExport(name);
      const functionName = binaryen.getExportInfo(exported).value;
      return binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(functionName)).body);
    } finally {
      module.dispose();
    }
  }
  for (const name of ["dotFP4", "dotFP4BlockQuarterUnits"])
    assert.equal(body(modules.get("original"), name), body(modules.get("relocated"), name), name);
  assert.notEqual(body(modules.get("original"), "dotFP4"), body(modules.get("disabled"), "dotFP4"),
    "the automatic FP4 batch must reach both source locations");
  for (const name of ["dotFP4", "dotFP4BlockQuarterUnits"])
    assert.equal(body(modules.get("original-scalar"), name), body(modules.get("relocated-scalar"), name), name);
  assert.notEqual(body(modules.get("original-scalar"), "dotFP4"),
    body(modules.get("control-scalar"), "dotFP4"), "the scalar FP4 table rewrite must reach both locations");

  const magnitudes = [0, 1, 2, 3, 4, 6, 8, 12];
  const twice = code => magnitudes[code & 7] * (code & 8 ? -1 : 1);
  const inputs = Array.from({ length: 2 }, (_, source) =>
    Uint8Array.from({ length: 32768 }, (_, i) => (i * (source ? 113 : 73) + (i >> 3) + source * 47) & 255));
  const instances = [];
  for (const bytes of modules.values()) {
    const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    const base = api.memory.grow(2) * 65536;
    const a = base + 32, b = a + 32768 + 64;
    const view = new Uint8Array(api.memory.buffer);
    view.set(inputs[0], a);
    view.set(inputs[1], b);
    instances.push({ api, a, b });
  }
  for (const count of [0, 1, 2, 15, 16, 31, 32, 33, 1023, 1024, 1031, 65536]) {
    let quarterUnits = 0;
    for (let i = 0; i < count; ++i) {
      const shift = (i & 1) * 4;
      quarterUnits += twice(inputs[0][i >> 1] >> shift) * twice(inputs[1][i >> 1] >> shift);
    }
    const expected = Math.fround(quarterUnits * 0.25);
    for (const { api, a, b } of instances) assert.equal(api.dotFP4(a, b, count), expected, `count ${count}`);
  }
  for (const { api, a, b } of instances) {
    let quarterUnits = 0;
    for (let i = 0; i < 32; ++i) {
      const shift = (i & 1) * 4;
      quarterUnits += twice(inputs[0][i >> 1] >> shift) * twice(inputs[1][i >> 1] >> shift);
    }
    assert.equal(api.dotFP4BlockQuarterUnits(a, b), quarterUnits);
    const end = api.memory.buffer.byteLength;
    assert.throws(() => api.dotFP4(end - 1, b, 3), WebAssembly.RuntimeError);
    assert.throws(() => api.dotFP4(a, end - 1, 3), WebAssembly.RuntimeError);
  }
  console.log("Relocated FP4 dot retained the tuned Wasm body, exact products, tails, and traps.");
} finally {
  rmSync(out, { recursive: true, force: true });
}
