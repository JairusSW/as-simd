import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
const fields = [
  ["recordId", [0xffffffffn, 0n]],
  ["statusFlags", [0n, 0x0017000000000000n]],
  ["idAndType", [0xffffffffn, 0x00ff000000000000n]],
];
for (const profile of ["plain", "narrow8", "words8", "mixed8"]) {
  const imports = { env: { abort() { throw new Error("AssemblyScript abort"); } } };
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(join(root, profile + ".wasm")), imports);
  const first = api.memory.grow(1) * 65536 + 1;
  const second = first + 4098;
  const memory = new Uint8Array(api.memory.buffer);
  const functions = readFileSync(join(root, profile + ".wat"), "utf8").split(/^ \(func /m);
  for (const [name, masks] of fields) {
    const run = api[name];
    if (profile !== "plain") {
      const body = functions.find(text => text.split(" ", 1)[0].endsWith("/" + name));
      const loop = /^( +)loop [^\n]*-as-simd-native-record-count\n([\s\S]*?)^\1end$/m.exec(body)?.[2];
      assert.ok(loop, `${profile}/${name}`);
      const gpRecords = profile === "words8" ? 8 : profile === "mixed8" ? 4 : 0;
      assert.equal(loop.match(/\bi64\.load\b/g)?.length ?? 0, gpRecords * 2 * masks.filter(Boolean).length);
      assert.equal(loop.match(/\bv128\.load\b/g)?.length ?? 0, (8 - gpRecords) * 2);
    }
    for (const count of [1, 7, 8, 9, 15, 16, 17]) {
      const edge = memory.length - count * 16;
      assert.equal(run(0, first, edge, count), count);
      for (const [a, b] of [[first, edge + 1], [edge + 1, first]])
        assert.throws(() => run(0, a, b, count), WebAssembly.RuntimeError);
      for (const position of [0, count - 1]) {
        for (let bit = 0; bit < 128; ++bit) {
          const address = second + 16 * position + (bit >> 3);
          memory[address] = 1 << (bit & 7);
          const observed = Number((masks[bit >> 6] >> BigInt(bit & 63)) & 1n);
          assert.equal(run(0, first, second, count), count - observed,
            [profile, name, count, position, bit].join("/"));
          memory[address] = 0;
        }
      }
      assert.equal(run(0, first, first, count), count);
    }
  }
}
console.log("Sampled record schedules agree on every bit, including their tails, exact aliases, and memory boundaries.");
