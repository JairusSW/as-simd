import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, pipeline] = process.argv.slice(2);
const seeds = {
  seededIndex: (a, b) => (a + b) ^ 0x9e3779b97f4a7c15n,
  combineFingerprints: (a, b) => (a ^ 0xd6e8feb86659fd93n) + (b | 1n),
  offsetFingerprint: (a, b) => (a - b) ^ 0xa0761d6478bd642fn,
};
const wrap = value => BigInt.asUintN(64, value);
function mix(x) {
  x = wrap(x);
  x = wrap((x ^ (x >> 30n)) * 0xbf58476d1ce4e5b9n);
  x = wrap((x ^ (x >> 27n)) * 0x94d049bb133111ebn);
  return x ^ (x >> 31n);
}
const size = 8192;
let state = 0x732a01d9;
const pattern = Uint8Array.from({ length: size }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
const transfers = new Map();
for (const profile of pipeline ? ["plain", "control", "hand", "serial", "auto"] : ["plain", "control", "hand", "auto"]) {
  const bytes = readFileSync(dir + "/" + profile + ".wasm");
  const text = pipeline ? readFileSync(dir + "/" + profile + ".wat", "utf8") : "";
  const module = b.readBinary(bytes);
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = (exports.memory.grow(1) + 1) * 65536 - size;
  const data = new Uint8Array(exports.memory.buffer, base, size);
  for (const [name, seed] of Object.entries(seeds)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    if (pipeline && (profile === "serial" || profile === "auto")) {
      const schedule = profile === "serial" ? "serial" : pipeline;
      const exported = text.match(new RegExp(`\\(export "${name}" \\(func ([^ )]+)\\)\\)`));
      const begin = exported ? text.indexOf(`\n (func ${exported[1]} `) : -1;
      const end = text.indexOf("\n (", begin + 1);
      const functionText = begin < 0 ? "" : text.slice(begin, end < 0 ? undefined : end);
      const loop = functionText.match(new RegExp(`\\bloop (\\S+-as-simd-seed-${schedule})\\s`));
      assert.ok(loop, name + " must select " + schedule);
      const backedge = functionText.indexOf(`br_if ${loop[1]}`, loop.index);
      assert.ok(backedge > loop.index, name + " must retain its grouped loop");
      const hot = functionText.slice(loop.index, backedge);
      assert.match(hot, /\bi64\.mul\b/);
      assert.equal(/\bi64x2\.mul\b/.test(hot), schedule !== "words", name + " SIMD multiply placement");
    } else if (!pipeline && (profile === "control" || profile === "auto")) {
      const extracts = body.match(/i64x2\.extract_lane\b/g)?.length ?? 0;
      assert.ok(extracts > 0 && /\bi64\.mul\b/.test(body) && /\bi64x2\.mul\b/.test(body), name + " must mix GP and SIMD");
      if (profile === "control") transfers.set(name, extracts);
      else {
        assert.equal(extracts * 2, transfers.get(name), name + " must share both SIMD inputs");
        console.log(name, transfers.get(name), "→", extracts, "lane transfers");
      }
    }
    for (const [dst, left, right, count] of [
      [3001, 11, 1309, 0], [3001, 11, 1309, 1], [3001, 11, 1309, 65],
      [26, 11, 1309, 65], [11, 26, 1309, 65], [11, 11, 1309, 65],
      [3001, 11, 11, 65], [8015, 11, 1309, 12], [3001, 8015, 1309, 12], [3001, 11, 8015, 12],
      ...(pipeline ? [
        [5201, 11, 2625, 127], [5201, 11, 2625, 128], [5201, 11, 2625, 129],
        [26, 11, 2625, 129], [11, 26, 2625, 129], [11, 11, 2625, 129], [5201, 11, 11, 129],
        [2640, 11, 2625, 129], [2608, 11, 2625, 129], [2625, 11, 2625, 129],
        [6161, 11, 2625, 129], [5201, 6161, 2625, 129], [5201, 11, 6161, 129],
      ] : []),
    ]) {
      const expected = pattern.slice();
      const view = new DataView(expected.buffer);
      data.set(pattern);
      let block = 0;
      for (; block < count; block++) {
        const offset = block * 16;
        if (Math.max(dst, left, right) + offset + 16 > size) break;
        const lane = laneOffset => mix(seed(
          view.getBigUint64(left + offset + laneOffset, true),
          view.getBigUint64(right + offset + laneOffset, true),
        ));
        const low = lane(0), high = lane(8);
        view.setBigUint64(dst + offset, low, true);
        view.setBigUint64(dst + offset + 8, high, true);
      }
      const run = () => exports[name](base + dst, base + left, base + right, count);
      if (block < count) assert.throws(run, WebAssembly.RuntimeError);
      else run();
      assert.deepEqual(data, expected, profile + "/" + name);
    }
  }
  module.dispose();
}
