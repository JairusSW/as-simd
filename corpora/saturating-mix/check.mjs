import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = "build/corpora/saturating-mix/";
assert.deepEqual(
  readFileSync(dir + "auto.wasm"),
  readFileSync(dir + "hand.wasm"),
);
for (const mode of ["auto", "plain", "hand"]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(dir + mode + ".wasm"));
  api.memory.grow(7);
  const a = 257,
    b = a + 131073,
    dst = b + 131073;
  const memory = new DataView(api.memory.buffer);
  for (const name of Object.keys(api).filter((key) => /^(add|sub)/.test(key))) {
    const size = name.endsWith("16") ? 2 : 1;
    const signed = name.includes("I");
    const max = 2 ** (8 * size - Number(signed)) - 1;
    const min = signed ? -max - 1 : 0;
    const type = (signed ? "Int" : "Uint") + size * 8;
    const read = (addr) => memory["get" + type](addr, true);
    const write = (addr, value) => memory["set" + type](addr, value, true);
    const subtract = name.startsWith("sub");
    for (const rhs of size === 1
      ? [0]
      : [min, min + 1, -1, 0, 1, max - 1, max]) {
      for (let i = 0; i < 65536; i++) {
        write(a + i * size, size === 1 ? i >>> 8 : i);
        write(b + i * size, size === 1 ? i : rhs);
      }
      api[name](dst, a, b, (65536 * size) / 16);
      for (let i = 0; i < 65536; i++) {
        const x = read(a + i * size),
          y = read(b + i * size);
        assert.equal(
          read(dst + i * size),
          Math.min(max, Math.max(min, subtract ? x - y : x + y)),
          name,
        );
      }
    }
  }
}
console.log(
  "All eight saturating operations match scalar clamping and the handwritten module.",
);

for (const [profile, reference] of [
  ["v8", "hand"],
  ["jsc", "auto"],
]) {
  assert.deepEqual(
    readFileSync(dir + "stereo-" + profile + ".wasm"),
    readFileSync(dir + "stereo-" + reference + ".wasm"),
  );
}
const stereoWat = readFileSync(dir + "stereo-auto.wat", "utf8");
assert.match(stereoWat, /i16x8\.sub_sat_s/);
assert.match(stereoWat, /i16x8\.add_sat_s/);
assert.doesNotMatch(stereoWat, /i16x8\.narrow/);
for (const mode of ["plain", "auto", "hand"]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(
    readFileSync(dir + "stereo-" + mode + ".wasm"),
  );
  api.memory.grow(9);
  const samples = new DataView(api.memory.buffer);
  const src = 513,
    dst = 263001;
  const clip = (value) => Math.max(-32768, Math.min(32767, value));
  for (const right of [-32768, -32767, -1, 0, 1, 32766, 32767]) {
    for (let i = 0; i < 65536; i++) {
      samples.setInt16(src + 4 * i, i - 32768, true);
      samples.setInt16(src + 4 * i + 2, right, true);
    }
    api.widenStereo(dst, src, 16384);
    for (let i = 0; i < 65536; i++) {
      const left = i - 32768;
      assert.equal(samples.getInt16(dst + 4 * i, true), clip(2 * left - right));
      assert.equal(
        samples.getInt16(dst + 4 * i + 2, true),
        clip(2 * right - left),
      );
    }
  }
}
console.log(
  "Stereo output matches wide scalar arithmetic followed by PCM16 clipping.",
);
