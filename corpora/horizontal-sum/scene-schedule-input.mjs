import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rasterize } from "./scene-input.mjs";

const [action, out, ...args] = process.argv.slice(2);
if (action === "prepare") {
  const rings = JSON.parse(readFileSync(args[0], "utf8")).features[0].geometry.coordinates;
  for (const width of [256, 1024]) {
    const size = width * width;
    const raster = rasterize(rings, width, width);
    const dense = new Uint8Array(2 * size);
    let state = 0x93f7a65b;
    for (let i = 0; i < dense.length; ++i) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      dense[i] = state;
    }
    for (const [name, pair] of [["map", raster], ["dense", dense]]) {
      const fixture = new Uint8Array(2 * size + 16);
      fixture.set(pair.subarray(0, size));
      fixture.set(pair.subarray(size), size + 16);
      writeFileSync(join(out, `${name}-${size}.bin`), fixture);
    }
  }
} else {
  const moments = action === "check-moments";
  assert.ok(moments || action === "check");
  const fixtures = [];
  function expectedMoments(input, size) {
    const tile = 65536;
    const expected = new Uint32Array(Math.ceil(size / tile) * 5);
    for (let base = 0; base < size; base += tile) {
      const record = (base / tile) * 5;
      for (let i = base; i < Math.min(size, base + tile); ++i) {
        const x = input[i], y = input[i + size + 16];
        expected[record] += x;
        expected[record + 1] += y;
        expected[record + 2] += x * x;
        expected[record + 3] += y * y;
        expected[record + 4] += x * y;
      }
    }
    return expected;
  }
  for (const size of [65536, 1048576]) {
    for (const name of ["map", "dense"]) {
      const input = readFileSync(join(out, `${name}-${size}.bin`));
      if (moments) {
        fixtures.push({ name, size, input, expected: expectedMoments(input, size) });
        continue;
      }
      const expected = new Uint32Array(3);
      let equalBlocks = 0;
      for (let block = 0; block < size; block += 16) {
        let equal = true;
        for (let lane = 0; lane < 16; ++lane) {
          const i = block + lane;
          const diff = input[i] - input[i + size + 16];
          expected[0] += Math.abs(diff);
          expected[1] += diff * diff;
          expected[2] += input[i];
          equal &&= diff === 0;
        }
        if (equal) ++equalBlocks;
      }
      fixtures.push({ name, size, input, expected });
      console.log(`${name} ${size}: ${equalBlocks} of ${size / 16} equal blocks`);
    }
  }
  if (moments) {
    for (const size of [0, 16, 65552]) {
      const input = new Uint8Array(2 * size + 16).fill(255);
      fixtures.push({ name: "solid", size, input, expected: expectedMoments(input, size) });
    }
  }
  for (const file of args) {
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
      env: { abort() { throw new Error("AssemblyScript abort"); } },
    });
    for (const { name, size, input, expected } of fixtures) {
      const ptr = api.__pin(api.__new(input.length + expected.byteLength + 2, 1)) + 1;
      const dst = ptr + input.length;
      let bytes = new Uint8Array(api.memory.buffer);
      bytes.set(input, ptr);
      bytes[dst + expected.byteLength] = 0xa5;
      const kernel = moments ? api.imageMoments : api.compareRaster;
      kernel(dst, ptr, ptr + size + 16, size >> 4);
      const actual = new DataView(api.memory.buffer, dst, expected.byteLength);
      assert.deepEqual(Array.from(expected, (_, i) => actual.getUint32(i * 4, true)), [...expected], `${file} ${name} ${size}`);
      bytes = new Uint8Array(api.memory.buffer);
      assert.equal(bytes[dst + expected.byteLength], 0xa5, `${file} ${name} ${size} wrote beyond its final record`);
      api.__unpin(ptr - 1);
    }
  }
  console.log(`${args.length} modules matched the scalar ${moments ? "image moment" : "raster"} oracle.`);
}
