import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = process.argv[2];
const kernels = ["audioClipCount", "floatSampleSummary", "telemetryCount", "integerWatermark"];
const sample = [
  NaN, -Infinity, Infinity, -0, 0, -1, 1, 1 + 2 ** -23, -(1 + 2 ** -23),
  1.5, 1.5 + 2 ** -23, -1.75, 0.001, 0.00099, 0.00101, -0.00001,
];
const integers = [0, 1, 0x71000000, 0x71000001, 0x80000000, 0xffffffff, 28];

for (const profile of ["plain", "control", "hand", "lanes", "packed"]) {
  const wat = readFileSync(dir + "/" + profile + ".wat", "utf8");
  const wasm = readFileSync(dir + "/" + profile + ".wasm");
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const limit = base + 65536;
  const data = new Uint8Array(api.memory.buffer);
  const view = new DataView(api.memory.buffer);
  for (const name of kernels) {
    const start = wat.search(new RegExp("\n \\(func \\$[^\\s]+/" + name + " \\("));
    assert.ok(start >= 0, name);
    const end = wat.indexOf("\n (func", start + 1);
    const code = wat.slice(start, end === -1 ? undefined : end);
    const context = profile + "/" + name;
    const wide = name === "telemetryCount";
    const dual = name === "floatSampleSummary";
    const unit = wide ? 8 : 4;
    const integer = name === "integerWatermark";
    assert.equal(code.includes("-wide-lane-count"), profile === "lanes" || profile === "packed", context);
    if (profile === "packed" && !wide) {
      assert.match(code, /i8x16\.narrow_i16x8_s/, context);
      assert.match(code, /i16x8\.narrow_i32x4_s/, context);
    }
    const src = base + 1, dst = base + 50003;
    function fill(blocks, uniform) {
      for (let i = 0; i < blocks * 16 / unit; i++) {
        const at = src + i * unit;
        const value = uniform ? (wide ? 0.0005 : 2) : sample[(i + (i >>> 2)) % sample.length];
        if (integer) view.setUint32(at, uniform ? 0xffffffff : integers[i % integers.length], true);
        else if (wide) view.setFloat64(at, value, true);
        else view.setFloat32(at, value, true);
      }
    }
    function check(blocks, out) {
      let first = 0, second = 0;
      for (let i = 0; i < blocks * 16; i += unit) {
        const p = src + i;
        if (integer) first += Number(view.getUint32(p, true) > 0x71000000);
        else if (wide) {
          const x = view.getFloat64(p, true);
          first += Number(x >= 0 && x < 0.001);
        } else {
          const x = view.getFloat32(p, true);
          first += Number(dual ? Number.isNaN(x) : x < -1 || x > 1);
          if (dual) second += Number(Math.abs(x) > 1.5);
        }
      }
      api[name](out, src, 0, blocks);
      assert.equal(view.getUint32(out, true), first, context + " count");
      if (dual) assert.equal(view.getUint32(out + 4, true), second, context + " second count");
    }
    for (const blocks of [0, 1, 3, 4, 5, 8, 9, 127, 128, 129, 511, 512, 513, 1027]) {
      fill(blocks, false);
      check(blocks, dst);
      check(blocks, src + 3);
      fill(blocks, true);
      check(blocks, dst);
    }
    data.fill(0x77, dst, dst + 8);
    assert.throws(() => api[name](dst, limit - 81, 0, 8), WebAssembly.RuntimeError, context);
    assert.ok(data.slice(dst, dst + 8).every(byte => byte === 0x77), context + " writes before source trap");
    if (dual) {
      view.setUint32(limit - 4, 12345, true);
      assert.throws(() => api[name](limit - 4, src, 0, 32), WebAssembly.RuntimeError, context);
      assert.equal(view.getUint32(limit - 4, true), 0, context + " first result before output trap");
    }
  }
}
