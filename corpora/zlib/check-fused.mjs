import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const [candidate = "fused", baseline = "hand", directory = "build/corpora/zlib"] = process.argv.slice(2);
for (const entry of ["encode", "app"]) {
  const variants = await Promise.all(
    [baseline, candidate].map(async (name) => {
      const bytes = readFileSync(
        directory + "/" + entry + "-" + name + ".wasm",
      );
      const {
        instance: { exports: api },
      } = await WebAssembly.instantiate(bytes, {
        env: { abort() { throw new WebAssembly.RuntimeError("AssemblyScript abort"); } },
      });
      api.memory.grow(5);
      return api;
    }),
  );
  for (const n of [
    0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 5551, 5552, 5553, 5568, 65520, 65535, 65536, 131072,
    131073,
  ]) {
    if (entry === "app" && n % 16) continue;
    const src = 32000;
    const size = variants[0].memory.buffer.byteLength;
    const values = Uint8Array.from(
      { length: size },
      (_, i) => (i * 139 + (i >> 8)) & 255,
    );
    for (const [dst, input] of [
      [src + n + 33, src],
      [src - 9, src],
      [src, src],
      [src + 1, src],
      [size - 13, src],
      [src, size - 1],
      [src, 0xfffffff8],
      [0xfffffffd, src],
    ]) {
      const outputs = variants.map((api) => {
        const mem = new Uint8Array(api.memory.buffer);
        mem.set(values);
        api.seedScratch?.(0x5a5a5a5a5a5a5a5an);
        let length;
        try {
          length =
            entry === "encode"
              ? api.encode(dst, input, n)
              : api.encodeStored(dst, input, 0, n >>> 4);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
        }
        return { length, mem, scratch: api.scratch?.() };
      });
      assert.equal(outputs[1].length, outputs[0].length);
      assert.equal(outputs[1].scratch, outputs[0].scratch);
      assert.deepEqual(outputs[1].mem, outputs[0].mem);
      if (dst === src + n + 33) {
        const stream = outputs[1].mem.subarray(dst, dst + outputs[1].length);
        assert.deepEqual(
          new Uint8Array(inflateSync(stream)),
          values.subarray(src, src + n),
        );
      }
    }
  }
}
console.log(
  "Paired zlib encoders preserved complete streams, overlapping copies and partial progress on traps.",
);
