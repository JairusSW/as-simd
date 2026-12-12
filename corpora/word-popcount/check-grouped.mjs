import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const length = 8192;
const wide = process.argv.includes("--wide");
const variants = await Promise.all(process.argv.slice(2).filter(file => file !== "--wide").map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  return { api, base: api.__pin(api.__new(length, 1)) };
}));
const data = Uint8Array.from({ length }, (_, i) => (i ^ i >>> 3) * 139);
const popcounts = Uint8Array.from({ length: 256 }, (_, i) => i.toString(2).replaceAll("0", "").length);
const operations = [
  ["bitmapCardinality", a => a, 129],
  ["bitmapIntersection", (a, b) => a & b, 129],
  ["hammingDistance", (a, b) => a ^ b, 129],
  ["genericSignedCounts", a => a, 1],
  ["namedCounts", a => a, 1],
].filter(([name]) => name in variants[0].api);
const scratch = ["vectorScratch", "byteScratch", "halfwordScratch", "wordScratch", "longScratch"];
for (const [name, operation, blocks] of operations) {
  for (const [dst, a, b] of [[17, 529, 2833], [521, 529, 2833], [537, 529, 2833],
    [2833, 529, 2833], [17, 529, 0x30000000], [17, 0x30000000, 2833], [0x30000000, 529, 2833]]) {
    const expected = data.slice();
    const view = new DataView(expected.buffer);
    const bounded = [dst, a, ...(name === "bitmapIntersection" || name === "hammingDistance" ? [b] : [])]
      .every(pointer => pointer + blocks * 16 <= length);
    if (bounded) {
      for (let block = 0; block < blocks; block++) {
        const offset = block * 16;
        const counts = [0, 0, 0, 0];
        for (let byte = 0; byte < 16; byte++) {
          counts[byte >>> 2] += popcounts[operation(expected[a + offset + byte], expected[b + offset + byte])];
        }
        if (wide) {
          view.setBigUint64(dst + offset, BigInt(counts[0] + counts[1]), true);
          view.setBigUint64(dst + offset + 8, BigInt(counts[2] + counts[3]), true);
        } else {
          for (let lane = 0; lane < 4; lane++) view.setUint32(dst + offset + lane * 4, counts[lane], true);
        }
      }
    }
    const observed = variants.map(({ api, base }) => {
      new Uint8Array(api.memory.buffer, base, length).set(data);
      api.seedScratch?.();
      const invoke = () => api[name](base + dst, base + a, base + b, blocks);
      if (bounded) invoke();
      else assert.throws(invoke, WebAssembly.RuntimeError, name);
      assert.deepEqual(new Uint8Array(api.memory.buffer, base, length), expected, name);
      return scratch.map(get => api[get]?.());
    });
    for (const result of observed.slice(1)) assert.deepEqual(result, observed[0], name);
  }
}
console.log("Grouped population counts matched the scalar oracle, including overlap, traps and live scratch.");
