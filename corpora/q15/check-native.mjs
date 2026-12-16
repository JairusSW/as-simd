import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, ...requested] = process.argv.slice(2);
const clamp = x => Math.max(-32768, Math.min(32767, x));
const multiply = (a, gain) => clamp((a * gain + 16384) >> 15);
const kernels = {
  variableWindow: (a, gain) => multiply(a, gain),
  saturatingMix: (a, gain, dst) => clamp(dst + multiply(a, gain)),
  stereoGain: (a, _, dst, lane) => multiply(a, lane % 2 ? -21357 : 24576),
  positiveWindow: (a, gain) => multiply(a, Math.max(0, gain)),
  reversePhase: a => clamp(-a),
};
const gains = [-32768, -32767, -24576, -1, 0, 1, 24576, 32767];
const wordBytes = 65536 * 2;
const size = 7 * 65536;
const initial = new Uint8Array(size);
const source = new DataView(initial.buffer);
for (let i = 0; i < 65536; i++) {
  source.setInt16(2 * i + 1, i - 32768, true);
  source.setInt16(wordBytes + 2 * i + 3, gains[i % gains.length], true);
  source.setInt16(2 * wordBytes + 2 * i + 5, (i * 13) ^ (i >>> 3), true);
}

for (const profile of requested.length ? requested : ["plain", "control", "hand", "auto", "strict"]) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const module = b.readBinary(bytes);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = api.memory.grow(size / 65536) * 65536;
  const memory = new Uint8Array(api.memory.buffer, base, size);
  for (const [name, evaluate] of Object.entries(kernels)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    if (profile === "auto" || profile === "strict") {
      assert.equal(body.includes("i16x8.relaxed_q15mulr_s"), profile === "auto" && name !== "reversePhase", name);
      assert.equal(body.includes("i16x8.q15mulr_sat_s"), profile === "strict" && name !== "reversePhase", name);
      if (name === "reversePhase") assert.match(body, /i16x8\.sub_sat_s\b/);
      if (profile === "auto" && (name === "stereoGain" || name === "positiveWindow"))
        assert.doesNotMatch(body, /i16x8\.eq\b/, name);
      if (profile === "auto" && (name === "variableWindow" || name === "saturatingMix"))
        assert.match(body, /i16x8\.eq\b/, name);
    }
    for (const [dst, a, gain, blocks] of [
      [2 * wordBytes + 5, 1, wordBytes + 3, 8192],
      [2 * wordBytes + 5, 1, wordBytes + 3, 0],
      [2 * wordBytes + 5, 1, wordBytes + 3, 267],
      [1, 1, wordBytes + 3, 257], [2, 1, wordBytes + 3, 257],
      [1, 2, wordBytes + 3, 257], [wordBytes + 9, 1, wordBytes + 3, 257],
      [size - 63, 1, wordBytes + 3, 9], [213, size - 63, wordBytes + 3, 9],
      [213, 1, size - 63, 9],
    ]) {
      memory.set(initial);
      const expected = initial.slice();
      const view = new DataView(expected.buffer);
      const usesGain = name !== "stereoGain" && name !== "reversePhase";
      let next = 0;
      for (; next < blocks; next++) {
        const at = next * 16;
        if (at + 16 + Math.max(dst, a, usesGain ? gain : 0) > size) break;
        const lanes = Array.from({ length: 8 }, (_, lane) => {
          const offset = at + lane * 2;
          return evaluate(view.getInt16(a + offset, true),
            usesGain ? view.getInt16(gain + offset, true) : 0, view.getInt16(dst + offset, true), lane);
        });
        for (let lane = 0; lane < lanes.length; lane++)
          view.setInt16(dst + at + lane * 2, lanes[lane], true);
      }
      const run = () => api[name](base + dst, base + a, base + gain, blocks);
      if (next !== blocks) assert.throws(run, WebAssembly.RuntimeError, name);
      else run();
      assert.deepEqual(memory, expected, `${profile}/${name} ${dst} ${a} ${gain} ${blocks}`);
    }
  }
  module.dispose();
}
console.log("Native Q15 matched the scalar oracle across all signed samples, corner products, aliases, and traps.");
