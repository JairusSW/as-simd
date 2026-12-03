import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
for (const mode of ["plain", "auto", "hand", "direct", "fallback", "count"]) {
  const file = "build/corpora/horizontal-sum/narrow-" + mode + ".wasm";
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  const p =
    3 +
    (api.__new ? api.__pin(api.__new(16384, 1)) : api.memory.grow(1) * 65536);
  for (const pattern of [0, 0xff, 0x80, 0x7f, "variable"]) {
    const setup = new DataView(api.memory.buffer);
    for (let i = 0; i < 2048; i++)
      setup.setUint8(
        p + i,
        pattern === "variable" ? i * 37 + (i >>> 4) : pattern,
      );
    for (const blocks of [0, 1, 3, 4, 5, 17, 101]) {
      const mem = new DataView(api.memory.buffer);
      let bytes = 0x12345678,
        signed = -1,
        union = 0x40000000,
        parity = 0x12345678,
        required = 0x79abcdef;
      for (let i = 0; i < blocks * 16; i++) {
        bytes ^= mem.getUint8(p + i);
        signed &= mem.getInt8(p + i);
        if (i % 2 === 0) {
          union |= mem.getUint16(p + i, true);
          parity ^= mem.getInt16(p + i, true);
          required &= mem.getUint16(p + i, true);
        }
      }
      for (const [name, expected] of Object.entries({
        packetParity: bytes,
        signedIntersection: signed,
        statusUnion: union,
        signedParity: parity,
        requiredFlags: required,
      }))
        assert.equal(
          api[name](p, blocks),
          expected,
          [mode, pattern, blocks, name].join(" "),
        );
    }
  }
  for (const name of [
    "packetParity",
    "signedIntersection",
    "statusUnion",
    "signedParity",
    "requiredFlags",
  ])
    assert.throws(
      () => api[name](api.memory.buffer.byteLength - 15, 1),
      WebAssembly.RuntimeError,
    );
}
console.log(
  "Seeded byte and halfword reductions matched scalar oracles, including empty inputs and traps.",
);
