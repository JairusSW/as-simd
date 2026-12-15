import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [directory, ...profiles] = process.argv.slice(2);
const moduleBytes = mode => readFileSync((directory ?? "build/corpora/frame-difference") + "/" + mode + ".wasm");
if (!directory) assert.deepEqual(moduleBytes("auto"), moduleBytes("hand"));
for (const mode of directory ? profiles : ["plain", "hand", "auto", "saturated"]) {
  const { instance } = await WebAssembly.instantiate(moduleBytes(mode), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const api = instance.exports;
  const { memory } = api;
  const widths = api.residualU32 ? [8, 16, 32] : [8, 16];
  if (directory && (mode === "auto" || mode === "native")) {
    const wat = readFileSync(directory + `/${mode}.wat`, "utf8");
    for (const name of widths.flatMap(bits => [`residualU${bits}`, `residualI${bits}`])) {
      const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
      assert.ok(body, name);
      if (mode === "auto") {
        assert.match(body, /i64\.sub/, name);
        assert.doesNotMatch(body, /\bcall\b/, name + " stays in integer registers");
      } else {
        assert.match(body, /\.min_[su]/, name);
        assert.match(body, /\.max_[su]/, name);
        assert.doesNotMatch(body, /v128\.bitselect/, name);
      }
    }
  }
  const stride = 65536 * widths.at(-1) / 8 + 1;
  const sizeBytes = 3 * stride + 1;
  const start = api.__new ? api.__pin(api.__new(sizeBytes, 1)) : memory.grow(Math.ceil(sizeBytes / 65536)) * 65536;
  const a = start + 1, b = a + stride, dst = b + stride;
  for (const bits of widths) {
    const size = bits / 8;
    const top = 2 ** bits - 1;
    const write = `setUint${bits}`;
    const read = `getUint${bits}`;
    const edges = [0, 1, top >>> 1, (top >>> 1) + 1, top - 1, top];
    const cases = bits === 8 ? [0, "descending", "borrowThroughTies"] :
      [...edges, "descending", "borrowThroughTies"];
    for (const other of cases) {
      let data = new DataView(memory.buffer);
      for (let i = 0; i < 65536; i++) {
        const left = bits === 8 ? i >>> 8 : bits === 16 ? i :
          edges[i] ?? (Math.imul(i, 0x9e3779b1) >>> 0);
        let right = bits === 8 ? i & 255 : other;
        if (other === "descending") right = top - (bits === 8 ? i & 255 : left);
        // Differ only at the first lane of each word. A borrow then
        // propagates through every equal lane until the word boundary.
        if (other === "borrowThroughTies") right = i % (8 / size) === 0 ? left ^ top : left;
        data[write](a + i * size, left, true);
        data[write](b + i * size, right, true);
      }
      for (const sign of ["U", "I"]) {
        const sample = sign === "U" ? read : `getInt${bits}`;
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
