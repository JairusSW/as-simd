import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = [];
for (const path of process.argv.slice(2)) {
  const { instance: { exports: wasm } } = await WebAssembly.instantiate(readFileSync(path));
  const address = wasm.memory.grow(1) * 65536;
  const input = new Uint8Array(wasm.memory.buffer, address, 112);
  const output = new Uint8Array(wasm.memory.buffer, address + 112, 16);
  variants.push({ checkMasks: wasm.checkMasks, address, input, output });
}
assert.ok(variants.length >= 2);

let seed = 0x543284de;
function randomByte() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed & 255;
}

const input = new Uint8Array(112);
const [original, ...optimized] = variants;
for (let pattern = 0; pattern < 16; pattern++) {
  for (let sample = 0; sample < 256; sample++) {
    for (let i = 0; i < input.length; i++) input[i] = randomByte();
    for (let chunk = 0; chunk < 4; chunk++) {
      const start = chunk * 16;
      if ((pattern & (1 << chunk)) === 0) {
        for (let i = start; i < start + 16; i++) input[i] &= 127;
      } else {
        input[start + (sample & 15)] |= 128;
      }
    }
    for (const variant of variants) {
      variant.input.set(input);
      variant.checkMasks(variant.address);
    }
    for (const variant of optimized)
      assert.deepEqual(variant.output, original.output, `dirty mask ${pattern}, sample ${sample}`);
  }
}
console.log("All 4,096 subdivided UTF-8 block error masks matched.");
