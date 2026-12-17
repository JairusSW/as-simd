import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { synthesizeTernaryLogic } from "../../transform/lib/ternary-logic.js";

const [dir, fastSelect] = process.argv.slice(2);
const profiles = ["plain", "control", "hand", "auto"].map(profile => `${dir}/${profile}.wasm`);
for (const args of [
  ["corpora/check.mjs"],
  ["corpora/stream-order/traps.mjs", "--kernels=channelOverlay,parityOverlay,protectedOverlay"],
]) execFileSync(process.execPath, [...args, ...profiles], { stdio: "inherit" });

if (fastSelect === "1") {
  const module = b.readBinary(readFileSync(`${dir}/auto.wasm`));
  try {
    for (const name of ["channelOverlay", "parityOverlay", "protectedOverlay"]) {
      const { value } = b.getExportInfo(module.getExport(name));
      const code = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
      assert.match(code, /v128\.bitselect/, name);
    }
  } finally {
    module.dispose();
  }
}

process.env.AS_SIMD_LOGIC_LITERAL_MASKS = "1";
for (const parity of [false, true]) {
  const mask = [0x00, 0xff, 0x17, 0x80, 0x37, 0xcf, 0x6b, 0xf0, 0x35, 0x41, 0x08, 0x7f, 0x04, 0xd0, 0x9e, 0x27];
  const inverse = mask.map(byte => byte ^ 255);
  const load = label => `(v128.load (local.get $${label}))`;
  const mix = label => {
    const input = parity ? `(v128.xor ${load("old")} ${load(label)})` : load(label);
    return label === "a" ? `(select ${load("old")} ${input} (i32.const 0))` : input;
  };
  const side = (label, mask) => `(v128.and ${mix(label)} (v128.const i8x16 ${mask.join(" ")}))`;
  const module = b.parseText(`(module (memory (export "memory") 1)
    (func $run (export "run") (param $a i32) (param $b i32) (param $old i32)
      (v128.store (i32.const 64) (v128.or ${side("a", mask)} ${side("b", inverse)}))))`);
  try {
    module.setFeatures(b.Features.SIMD128);
    const fn = module.getFunction("run"), store = b.getFunctionInfo(fn).body;
    const original = b.getExpressionInfo(store).value;
    const result = synthesizeTernaryLogic(module, fn, original, true, fastSelect === "1" ? 1 : 3, true);
    if (fastSelect === "1" || parity) assert.notEqual(result, original);
    b._BinaryenStoreSetValue(store, result);
    assert.ok(module.validate());
    const code = module.emitText();
    if (fastSelect === "1") assert.match(code, /v128\.bitselect/);
    if (parity && fastSelect === "1") assert.equal(code.match(/v128\.xor/g)?.length, 1);
    const { run, memory } = new WebAssembly.Instance(new WebAssembly.Module(module.emitBinary())).exports;
    const bytes = new Uint8Array(memory.buffer);
    for (let sample = 0; sample < 256; ++sample) {
      for (let i = 0; i < 48; ++i) bytes[96 + i] = (sample * (17 + i) + i * 23) & 255;
      run(96, 112, 128);
      for (const [i, select] of mask.entries()) {
        const expected = (bytes[96 + i] & select) | (bytes[112 + i] & (select ^ 255));
        assert.equal(bytes[64 + i], expected ^ (parity ? bytes[128 + i] : 0));
      }
    }
    bytes.fill(17, 64, 80);
    assert.throws(() => run(96, 65530, 128), WebAssembly.RuntimeError);
    assert.throws(() => run(96, 112, 65530), WebAssembly.RuntimeError);
    assert.deepEqual([...bytes.subarray(64, 80)], Array(16).fill(17));
  } finally {
    module.dispose();
  }
}
console.log("Complementary masks match handwritten operations and preserve trapping loads.");
