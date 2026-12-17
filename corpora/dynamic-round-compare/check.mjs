import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
const scalar = paths[0] === "--scalar";
if (scalar) paths.shift();
const edges = [-Infinity, -(2 ** 24), -1.0000000000000002, -1, -0.9999999999999999,
  -0.5, -(2 ** -149), -0, 0, 2 ** -149, 0.5, 0.9999999999999999, 1, 1.0000000000000002,
  16777215, 16777216, 16777217, 16777218, 4294967295, 4294967296, Infinity, NaN];

for (const path of paths) {
  const effects = [];
  let time, ticks, trap;
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
    fixture: {
      deadline() {
        effects.push("deadline");
        if (trap) throw new Error("deadline trap");
        return ticks;
      },
      arrival() {
        effects.push("arrival");
        return time;
      },
    },
  });
  if (scalar) {
    for (const x of edges) for (const y of edges) {
      effects.length = 0;
      time = x;
      ticks = y | 0;
      assert.equal(api.arrivalFits(), Number(Math.ceil(x) <= ticks), path);
      assert.deepEqual(effects, ["deadline", "arrival"]);
      assert.equal(api.fractionalBound(x, y), Number(Math.floor(x) < y), path);
      assert.equal(api.sameFullBin(x, y), Number(Math.floor(Math.fround(x)) <= Math.floor(Math.fround(y))), path);
    }
    effects.length = 0;
    trap = true;
    assert.throws(() => api.arrivalFits(), /deadline trap/);
    assert.deepEqual(effects, ["deadline"]);
    continue;
  }
  const base = api.memory.grow(1) * 65536;
  const view = new DataView(api.memory.buffer, base, 65536);
  const src = 3, cutoff = 20001, dst = 40007;
  const integerBounds = [0, 1, -1, -2147483648, 2147483647, 16777215, 16777216, 16777217, -16777217, -2, 3];
  const floatBounds = [NaN, Infinity, -Infinity, -1.25, -1, -0, 0, 0.5, 1, 16777216, 16777218];
  const cases = edges.flatMap(value => integerBounds.map(limit => [value, limit]));
  const size = (cases.length + 3) & ~3;
  function check(name, width, write, expected) {
    const lanes = 16 / width;
    for (let i = 0; i < size; ++i) {
      const [value, limit] = cases[i % cases.length];
      write(i, value, limit);
    }
    api[name](base + dst, base + src, base + cutoff, size / lanes);
    for (let i = 0; i < size; ++i) {
      const [value, limit] = cases[i % cases.length];
      const actual = width === 4 ? BigInt(view.getUint32(dst + width * i, true)) :
        view.getBigUint64(dst + width * i, true);
      const mask = expected(value, limit) ? BigInt.asUintN(8 * width, -1n) : 0n;
      assert.equal(actual, mask, `${path}/${name}/${value}/${limit}`);
    }
  }
  const write32 = (i, value, limit) => {
    view.setFloat32(src + 4 * i, value, true);
    view.setInt32(cutoff + 4 * i, limit, true);
  };
  check("sensorBinGate", 4, write32, (value, limit) => Math.floor(Math.fround(value)) < Math.fround(limit));
  check("magnitudeGate", 4, write32, (value, limit) => Math.trunc(Math.abs(Math.fround(value))) >= Math.fround(limit >>> 0));
  check("intervalOverlap", 4, (i, value, limit) => {
    view.setFloat32(src + 4 * i, value, true);
    view.setFloat32(cutoff + 4 * i, floatBounds[integerBounds.indexOf(limit)], true);
  }, (value, limit) => Math.floor(Math.fround(value)) < Math.ceil(Math.fround(floatBounds[integerBounds.indexOf(limit)])));
  check("timestampGate", 8, (i, value, limit) => {
    view.setUint32(src + 16 * (i >> 1) + 4 * (i & 1), limit, true);
    view.setFloat64(cutoff + 8 * i, value, true);
  }, (value, limit) => Math.ceil(value) <= (limit >>> 0));
}
console.log("Dynamic rounding comparisons agree at float boundaries and preserve operand effects.");
