import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [directory, ...profiles] = process.argv.slice(2);
const moduleBytes = mode => readFileSync((directory ?? "build/corpora/frame-difference") + "/" + mode + ".wasm");
if (!directory) assert.deepEqual(moduleBytes("auto"), moduleBytes("hand"));
for (const mode of directory ? profiles : ["plain", "hand", "auto", "saturated"]) {
  const { instance } = await WebAssembly.instantiate(moduleBytes(mode), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  if (directory && mode === "auto") {
    const wat = readFileSync(directory + "/auto.wat", "utf8");
    for (const name of ["residualU8", "residualI8", "residualU16", "residualI16"]) {
      const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
      assert.ok(body, name);
      assert.match(body, /i64\.sub/, name);
      assert.doesNotMatch(body, /\bcall\b/, name + " stays in integer registers");
    }
  }
  const api = instance.exports;
  const { memory } = api;
  const start = api.__new ? api.__pin(api.__new(3 * 131073 + 1, 1)) : memory.grow(7) * 65536;
  const a = start + 1, b = a + 131073, dst = b + 131073;
  for (const bits of [8, 16]) {
    const size = bits / 8;
    const top = 2 ** bits - 1;
    const write = bits === 8 ? "setUint8" : "setUint16";
    const read = bits === 8 ? "getUint8" : "getUint16";
    const cases = bits === 8 ? [0, "descending", "borrowThroughTies"] :
      [0, 1, 32767, 32768, 65534, 65535, "descending", "borrowThroughTies"];
    for (const other of cases) {
      let data = new DataView(memory.buffer);
      for (let i = 0; i < 65536; i++) {
        const left = bits === 8 ? i >>> 8 : i;
        let right = bits === 8 ? i & 255 : other;
        if (other === "descending") right = top - (bits === 8 ? i & 255 : i);
        // Differ only at the first lane of each word. A borrow then
        // propagates through every equal lane until the word boundary.
        if (other === "borrowThroughTies") right = i % (8 / size) === 0 ? left ^ top : left;
        data[write](a + i * size, left, true);
        data[write](b + i * size, right, true);
      }
      for (const sign of ["U", "I"]) {
        const sample = sign === "U" ? read : bits === 8 ? "getInt8" : "getInt16";
        api["residual" + sign + bits](dst, a, b, 65536 * size / 16);
        data = new DataView(memory.buffer);
        for (let i = 0; i < 65536; i++) {
          const offset = i * size;
          assert.equal(data[read](dst + offset, true),
            Math.abs(data[sample](a + offset, true) - data[sample](b + offset, true)),
            `${mode} ${sign}${bits} case ${other} lane ${i}`);
        }
      }
    }
  }
}
console.log("All frame differences matched their scalar oracle.");
