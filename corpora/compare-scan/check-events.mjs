import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = process.argv[2] ?? "build/compare-scan-events";
const profiles = process.env.AS_SIMD_COMPARE_PROFILES?.split(" ") ?? ["plain", "control", "hand", "auto", "auto-wago", "shared"];

for (const profile of profiles) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${root}/${profile}.wasm`), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const view = new DataView(api.memory.buffer);
  const start = base + 19;
  for (const [name, width, lane] of [["commonPrefix", 1, 1], ["commonUtf16", 2, 2], ["unchangedRecords", 2, 16]]) {
    const call = (ptr, span) => api[name](0, 0, ptr, span);
    const set = width === 1 ? (ptr, code) => view.setUint8(ptr, code) : (ptr, code) => view.setUint16(ptr, code, true);
    const event = code => code === 34 || code === 92 || (width === 2 && code < 32);
    for (const bytes of [0, 1, 2, 15, 16, 17, 63, 64, 65, 79, 80, 81, 95, 96, 97, 128, 257, 513]) {
      for (let i = 0; i < bytes + 16; i += width) set(start + i, 35);
      const done = name === "commonUtf16" ? bytes & ~1 : bytes;
      assert.equal(call(start, bytes), done);
      for (let i = 0; i + width <= done; i += width) {
        const codes = width === 1 ? [0, 31, 32, 34, 35, 92, 127, 255] :
          [0, 31, 32, 34, 35, 92, 127, 128, 0x122, 0x15c, 0x8122, 0xd800, 0xffff];
        for (const code of codes) {
          set(start + i, code);
          assert.equal(call(start, bytes), event(code) ? i - i % lane : done, `${profile}/${name}/${bytes}/${i}/${code}`);
        }
        set(start + i, 35);
      }
    }
    const last = view.byteLength - 128;
    for (let i = 0; i < 128; i += width) set(last + i, 35);
    assert.throws(() => call(last, 256), WebAssembly.RuntimeError);
    for (const hit of [0, 32, 64, 96]) {
      set(last + hit, 34);
      assert.equal(call(last, 256), hit);
      set(last + hit, 35);
    }
    if (name === "commonUtf16") {
      const clipped = view.byteLength - 112;
      set(clipped + 96, 34);
      assert.throws(() => call(clipped, 256), WebAssembly.RuntimeError);
    }
  }
}
console.log("Grouped event scans matched narrowing, lane offsets, tails, and trap order.");
