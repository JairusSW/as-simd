import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [baseline, ...others] = process.argv.slice(2);
const apis = await Promise.all([baseline, ...others].map(async path =>
  (await WebAssembly.instantiate(readFileSync(path))).instance.exports));
const [dst, a, b, bias, trace] = [5, 105, 205, 305, 404];
const init = Uint8Array.from({ length: 512 }, (_, i) => (i * 57 + (i >> 2)) & 255);
const signed = byte => (byte << 24) >> 24;
for (const api of apis) {
  const mem = new Uint8Array(api.memory.buffer);
  const view = new DataView(api.memory.buffer);
  const end = mem.length - 15;
  for (const [p1, p2, p3, output, expectedTrace] of [
    [a, b, bias, dst, 123],
    [end, b, bias, dst, 1],
    [a, end, bias, dst, 12],
    [a, b, end, dst, 123],
    [a, b, bias, end, 123],
  ]) {
    mem.set(init);
    view.setInt32(trace, 0, true);
    if (expectedTrace === 123 && p3 !== end && output !== end) {
      api.dot(output, p1, p2, p3, trace);
      for (let lane = 0; lane < 16; lane += 4) {
        let expected = view.getUint32(bias + lane, true);
        for (let j = lane; j < lane + 4; j++)
          expected += signed(init[a + j]) * Math.min(init[b + j], 127);
        assert.equal(view.getUint32(dst + lane, true), expected >>> 0);
      }
    } else {
      assert.throws(() => api.dot(output, p1, p2, p3, trace), WebAssembly.RuntimeError);
      assert.deepEqual(mem.slice(dst, dst + 16), init.slice(dst, dst + 16));
    }
    assert.equal(view.getInt32(trace, true), expectedTrace);
  }
}

for (const mode of ["nonnegative", "high", "mixed"]) {
  const outcomes = apis.map(api => {
    const bytes = new Uint8Array(api.memory.buffer);
    bytes.set(init);
    for (let i = 0; i < 16; i++) {
      const weight = init[b + i];
      bytes[b + i] = mode === "nonnegative" ? weight & 127 : mode === "high" ? weight | 128 : weight;
    }
    api.unbounded(dst, a, b);
    return bytes.slice(dst, dst + 16);
  });
  for (const actual of outcomes.slice(1)) assert.deepEqual(actual, outcomes[0]);
}
