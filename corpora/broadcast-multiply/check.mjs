import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
assert.equal(files.length, 4);
assert.notDeepEqual(readFileSync(files[1]), readFileSync(files[2]));
assert.notDeepEqual(readFileSync(files[2]), readFileSync(files[3]));
for (const file of files) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const page = api.memory.grow(1) * 65536;
  const view = new DataView(api.memory.buffer);
  const input = [0, 1, 0x7fff, 0x8000, 0xfffe, 0xffff, 0x5555, 0xaaaa];
  for (const bias of [0, 1, 3]) {
    const src = page + 3;
    const dst = bias ? src + bias : src + 32;
    for (let factor = 0; factor <= 65535; factor++) {
      for (let i = 0; i < input.length; i++)
        view.setUint16(src + 2 * i, input[i], true);
      api.pcmBias(dst, src, factor | 0x7f0000, 1);
      for (let i = 0; i < input.length; i++)
        assert.equal(
          view.getUint16(dst + 2 * i, true),
          (input[i] * factor + 31) & 65535,
        );
    }
  }
  const src = page + 3;
  const dst = page + 33;
  view.setUint16(src, 65535, true);
  view.setUint16(dst, 0xaabb, true);
  assert.throws(
    () => api.colorResidual(dst, src, page + 65530, 1),
    WebAssembly.RuntimeError,
  );
  assert.equal(view.getUint16(dst, true), 0xaabb);
  view.setUint16(page + 65530, 0xaabb, true);
  assert.throws(
    () => api.pcmBias(page + 65530, src, 65535, 1),
    WebAssembly.RuntimeError,
  );
  assert.equal(view.getUint16(page + 65530, true), 0xaabb);
}
console.log(
  "All 65,536 gains matched the scalar oracle with unaligned and overlapping stores.",
);
