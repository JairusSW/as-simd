import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const sparse = process.env.AS_SIMD_FIR_SPARSE_CAPTURE === "1";
const portable = process.env.AS_SIMD_FIR_PORTABLE_CAPTURE === "1" || process.env.AS_SIMD_FIR_WEIGHTS_CAPTURE === "1";
const inPlace = process.env.AS_SIMD_FIR_IN_PLACE_CAPTURE === "1";
const sparseFilters = {
  sparseEchoPcm: { step: 8, tap: 16, weights: [19841, 5123, -3097, 1421], rounded: true },
  dilatedChannels: {
    step: 16, tap: 32, weights: [[3, 5, -7, 13], [-5, 11, 17, -3], [7, -13, 3, 19], [23, 3, -11, 5]],
  },
};
const denseFilters = {
  smoothPcm: { step: 8, tap: 2, weights: [211, 1129, 4081, 21926, 4081, 1129, 211], rounded: true },
  slopePcm: { step: 8, tap: 2, weights: [29, -177, 729, -4512, 4512, -729, 177, -29] },
  channelFir: {
    step: 16, tap: 16, weights: [[3, -5, 7, -2147483648], [19, 23, -29, 31], [19, 23, -29, 31], [-3, 5, -7, -2147483648]],
  },
};
const filters = inPlace ? { channelFir: denseFilters.channelFir, dilatedChannels: sparseFilters.dilatedChannels } :
  portable ? { ...denseFilters, ...sparseFilters } : sparse ? sparseFilters : denseFilters;
const [plainFile, ...files] = process.argv.slice(2);
assert.ok(plainFile && files.length);
const profiles = await Promise.all([plainFile, ...files].map(async file => {
  const bytes = readFileSync(file);
  const module = b.readBinary(bytes);
  const multiplies = {};
  const loads = {};
  for (const name of Object.keys(filters)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    const stores = (body.match(/\(v128\.store /g) ?? []).length;
    assert.ok(stores > 0, name);
    multiplies[name] = (body.match(/\(i32x4\.mul/g) ?? []).length / stores;
    loads[name] = (body.match(/\(v128\.load/g) ?? []).length / stores;
  }
  module.dispose();
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  const base = api.memory.grow(1) * 65536;
  return { api, base, file, multiplies, loads };
}));
for (const profile of profiles.filter(({ file }) => file.endsWith("/auto.wasm"))) {
  for (const [name, count] of Object.entries(profile.multiplies))
    assert.ok(count < profiles[0].multiplies[name], `${profile.file} ${name}: ${count} multiplies`);
}
for (const profile of profiles.filter(({ file }) => !inPlace && !sparse && !portable && /\/roll[24]\.wasm$/.test(file))) {
  const auto = profiles.find(({ file }) => file.endsWith("/auto.wasm"));
  for (const [name, count] of Object.entries(profile.loads))
    assert.ok(count < auto.loads[name], `${profile.file} ${name}: ${count} vector loads per vector store`);
}
if (process.env.AS_SIMD_FIR_WEIGHTS_CAPTURE === "1" && process.env.AS_SIMD_FIR_WEIGHT_POLICY !== "all") {
  const control = profiles.find(({ file }) => file.endsWith("/control.wasm"));
  const selected = profiles.find(({ file }) => file.endsWith("/roll2.wasm"));
  if (control && selected) assert.ok(selected.multiplies.channelFir < control.multiplies.channelFir,
    "The guarded interleaved filter groups repeated lane coefficients");
}

let state = 0x791ac903;
const input = Uint8Array.from({ length: 65536 }, () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state >>> 24;
});
for (const [name, { step, tap, weights, rounded }] of Object.entries(filters)) {
  const footprint = (weights.length - 1) * tap + step;
  for (const blocks of [0, 1, 3, 16, 31, 32, 33, 34, 63, 64, 65, 129]) {
    const src = 8193;
    const ending = input.length - Math.max(0, blocks - 1) * step - footprint;
    const forwardLimit = src - Math.max(0, blocks - 1) * (16 - step);
    const cases = [[src, 16001], [src, src - 1], [src, src], [src, src + 1],
      [src, forwardLimit - 1], [src, forwardLimit], [src, forwardLimit + 1],
      [ending, 16001], [ending + 1, 16001], [src, input.length - blocks * 16 + 1]];
    for (const [source, dst] of cases) {
      const expected = input.slice();
      const view = new DataView(expected.buffer);
      let trap = false;
      for (let block = 0; block < blocks; block++) {
        const start = source + block * step, output = dst + block * 16;
        if (start + footprint > expected.length || output + 16 > expected.length) {
          trap = true;
          break;
        }
        const result = [0, 1, 2, 3].map(lane => {
          let sum = 0;
          for (const [i, weight] of weights.entries()) {
            const addr = start + i * tap;
            const sample = step === 8 ? view.getInt16(addr + lane * 2, true) : view.getInt32(addr + lane * 4, true);
            sum = (sum + Math.imul(sample, Array.isArray(weight) ? weight[lane] : weight)) | 0;
          }
          return rounded ? (sum + 16384) >> 15 : sum;
        });
        for (const [lane, value] of result.entries()) view.setInt32(output + lane * 4, value, true);
      }
      for (const { api, base, file } of profiles) {
        const memory = Buffer.from(api.memory.buffer, base, input.length);
        memory.set(input);
        const label = `${file} ${name} ${blocks} blocks from ${source} to ${dst}`;
        const run = () => api[name](base + dst, base + source, 0, blocks);
        if (trap) assert.throws(run, WebAssembly.RuntimeError, label); else run();
        assert.ok(memory.equals(expected), label);
      }
    }
  }
}
console.log("FIR filters matched the scalar oracle for wrapping arithmetic, rounded PCM, overlap, and trap boundaries.");
