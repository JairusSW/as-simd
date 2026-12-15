import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const size = 65536;
let seed = 0xfc3182d7;
const fixture = Uint8Array.from({ length: size }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed;
});

const cases = [
  [3, 8991, 18017, 27019, 36023, 0],
  [3, 8991, 18017, 27019, 36023, 1],
  [3, 8991, 18017, 27019, 36023, 255],
  [3, 8991, 18017, 27019, 36023, 256],
  [3, 8991, 18017, 27019, 36023, 257],
  [3, 8991, 18017, 27019, 36023, 273],
  [3, 8991, 18017, 18017, 36023, 273],
  [3, 8991, 18017, 27019, 18017, 273],
  [3, 8991, 18017, 18017, 18017, 273],
  [3, 8991, 18017, 18016, 36023, 273],
  [3, 8991, 18017, 18018, 36023, 273],
  [3, 3, 18017, 27019, 36023, 273],
  [3, 4, 18017, 27019, 36023, 273],
  [4, 3, 18017, 27019, 36023, 273],
  [3, 18017, 18017, 27019, 36023, 273],
  [3, 18017 + 16 * 273, 18017, 27019, 36023, 273],
  [27019, 8991, 18017, 27019, 36023, 273],
  [3, 36023, 18017, 27019, 36023, 273],
  [3, 8991, size - 4096, 27019, 36023, 256],
  [3, 8991, size - 4098, 27019, 36023, 256],
  [3, size - 4095, 18017, 27019, 36023, 256],
  [size - 4095, 8991, 18017, 27019, 36023, 256],
  [3, 8991, 18017, size - 4095, 36023, 256],
];

function oracle(mode, [lo, hi, mid, a, b, blocks]) {
  const output = fixture.slice();
  const view = new DataView(output.buffer);
  const stride = 1 << mode;
  const load = (ptr) => mode === 0 ? view.getUint8(ptr) : mode === 1 ? view.getInt16(ptr, true) : view.getInt32(ptr, true);
  const store = (ptr, n) => mode === 0 ? view.setUint8(ptr, n) :
    mode === 1 ? view.setInt16(ptr, n, true) : view.setInt32(ptr, n, true);
  const render = (x, y) => mode === 0 ? Math.min(255, ((x + y + 1) >> 1) + 24) :
    mode === 1 ? Math.max(-32768, Math.min(32767, x + y)) : Math.max(x, y);
  for (const [destination, sources, operation] of [
    [mid, [a, b], render],
    [lo, [mid, mid + stride, mid + 2 * stride], Math.min],
    [hi, [mid, mid + stride, mid + 2 * stride], Math.max],
  ]) {
    for (let off = 0; off < blocks * 16; off += 16) {
      if (Math.max(destination, ...sources) + off + 16 > size) return [output, true];
      const lanes = Array.from({ length: 16 / stride }, (_, i) =>
        operation(...sources.map((ptr) => load(ptr + off + i * stride))));
      lanes.forEach((n, i) => store(destination + off + i * stride, n));
    }
  }
  return [output, false];
}

const kernels = ["lumaEnvelope", "pcmEnvelope", "depthEnvelope"];
for (const profile of ["plain", "control", "hand", "auto"]) {
  const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: { abort() { throw Error("unexpected AssemblyScript abort"); } },
  });
  const base = exports.memory.grow(1) * size;
  const memory = new Uint8Array(exports.memory.buffer, base, size);
  for (const [mode, name] of kernels.entries()) {
    for (const args of cases) {
      const [expected, trapped] = oracle(mode, args);
      memory.set(fixture);
      const call = () => exports[name](...args.map((arg, i) => i === 5 ? arg : base + arg));
      if (trapped) assert.throws(call, WebAssembly.RuntimeError);
      else call();
      assert.deepEqual(memory, expected, `${profile}/${name}/${args}`);
    }
  }
}
console.log("All window profiles matched the independent lane and trap-prefix oracle.");
