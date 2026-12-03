import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = "build/corpora/horizontal-sum/";
const seed = Uint8Array.from(
  { length: 65536 },
  (_, i) => (i * 239 + (i >> 3) * 17) & 255,
);
const data = new DataView(seed.buffer);
const modes = [
  "plain",
  "off",
  "on",
  "auto",
  "hand",
  "direct",
  "live-plain",
  "live-auto",
];
const modules = new Map();
for (const mode of modes) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(dir + mode + ".wasm"));
  api.memory.grow(1);
  modules.set(mode, api);
}
const run = (mode, name, args) => {
  const api = modules.get(mode),
    view = new Uint8Array(api.memory.buffer);
  view.set(seed);
  let value;
  try {
    value = api[name](...args) >>> 0;
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    value = "trap";
  }
  return [value, view.slice()];
};
for (const name of [
  "counters",
  "correlation",
  "absoluteDifference",
  "brightness",
])
  for (const n of [0, 1, 3, 4, 5, 9, 257, 2047]) {
    let sum = 0;
    for (let off = 0; off < n * 16; ) {
      if (name === "counters") {
        sum += data.getUint32(1 + off, true);
        off += 4;
      } else if (name === "correlation") {
        sum += data.getInt16(1 + off, true) * data.getInt16(133 + off, true);
        off += 2;
      } else {
        sum +=
          name === "brightness"
            ? seed[1 + off]
            : Math.abs(seed[1 + off] - seed[133 + off]);
        off++;
      }
    }
    for (const mode of modes.slice(0, 6))
      assert.equal(run(mode, name, [0, 1, 133, n])[0], sum >>> 0);
  }
for (const name of ["live", "feedback", "repeated", "dependent"])
  for (const n of [0, 1, 3, 4, 5, 9, 33])
    for (const p of [1, 71, 65520, 65521, 0xfffffff1])
      for (const out of [9, 65523]) {
        const args = [p, n, out, 0x7fff1234];
        assert.deepEqual(
          run("live-auto", name, args),
          run("live-plain", name, args),
        );
      }
function loopExtractions(mode) {
  const wat = readFileSync(dir + mode + ".wat", "utf8");
  return wat
    .split("\n (func ")
    .slice(1)
    .some((fn) => {
      const extract = fn.indexOf("i32x4.extract_lane");
      return extract >= 0 && extract < fn.lastIndexOf("br $while");
    });
}
assert.ok(loopExtractions("plain"));
assert.ok(!loopExtractions("on"));
console.log(
  "All four reductions matched the modular scalar oracle. Traps, live vectors and loop-carried dependencies matched plain ASC.",
);

for (const length of [-5, 0, 15, 16, 17, 63, 64, 65, 1232])
  for (const ptr of [3, 65518, 65521]) {
    const args = [ptr, length, 0x7fffff77];
    assert.deepEqual(
      run("live-plain", "window", args),
      run("live-auto", "window", args),
    );
  }
for (const stop of [-1, 0, 1, 13, 2000])
  assert.deepEqual(
    run("live-plain", "stopsOnSum", [1, stop]),
    run("live-auto", "stopsOnSum", [1, stop]),
  );
