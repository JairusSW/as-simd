import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir] = process.argv.slice(2);
const cases = [
  [0, 16384, 0], [0, 16384, 1], [2, 16385, 4], [2, 16385, 5],
  [2, 16385, 9], [1, 16385, 130], [1001, 1001, 257],
  [1000, 1001, 257], [1001, 1000, 257], [1005, 1000, 257],
  [31197, 9001, 99], [9001, 31197, 99], [9001, 32752, 1],
  [9001, 32753, 1], [32753, 9001, 1], [9001, 32764, 32],
];
const forms = {
  brightEdges: [3, false, Math.max, (x) => x > 82],
  shadowMask: [5, false, Math.min, (x) => x <= 200],
  signedSignal: [4, true, Math.max, (x) => x >= -17],
  lowResidual: [5, true, Math.min, (x) => x < 31],
};
const size = 32768;
let state = 0xe23579b3;
const image = Uint8Array.from({ length: size }, () => {
  state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
  return state;
});
function reference([dst, src, blocks], [taps, signed, reduce, passes]) {
  const bytes = image.slice();
  for (let off = 0; off < blocks * 16; off += 16) {
    if (dst + off + 16 > size || src + off + 15 + taps > size) return [bytes, true];
    const result = Uint8Array.from({ length: 16 }, (_, i) => {
      const lanes = Array.from({ length: taps }, (_, k) => {
        const x = bytes[src + off + i + k];
        return signed && x >= 128 ? x - 256 : x;
      });
      return passes(reduce(...lanes)) ? 255 : 0;
    });
    bytes.set(result, dst + off);
  }
  return [bytes, false];
}

const profiles = process.argv.length > 3 ? process.argv.slice(3) : ["plain", "polyfill", "control", "auto"];
for (const profile of profiles) {
  const wasm = readFileSync(`${dir}/${profile}.wasm`);
  if (profile === "auto") {
    const module = b.readBinary(wasm);
    for (const kernel of Object.keys(forms)) {
      const { value } = b.getExportInfo(module.getExport(kernel));
      const text = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
      assert.match(text, /\bi64\.store\b/, kernel);
      assert.doesNotMatch(text, /\(call /, kernel);
    }
    module.dispose();
  }
  const { instance: { exports } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("unexpected AssemblyScript abort"); } },
  });
  const owned = profile === "polyfill" || (profile === "control" && profiles.includes("polyfill"));
  const base = owned ? exports.__pin(exports.__new(size, 1)) :
    (exports.memory.grow(1) + 1) * 65536 - size;
  for (const [kernel, form] of Object.entries(forms)) {
    for (const args of cases) {
      const [output, trapped] = reference(args, form);
      // The boxed polyfill allocates from the heap during execution.
      if (owned && trapped) continue;
      const [dst, src, count] = args;
      const data = () => new Uint8Array(exports.memory.buffer, base, size);
      data().set(image);
      const call = () => exports[kernel](base + dst, base + src, 0, count);
      if (trapped) assert.throws(call, WebAssembly.RuntimeError);
      else call();
      assert.deepEqual(data(), output, `${profile}/${kernel}/${args}`);
    }
  }
}
console.log("All profiles matched the signed and unsigned lane oracle, including aliases and trap prefixes.");
