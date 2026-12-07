import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const versions = await Promise.all(
  process.argv
    .slice(2)
    .map(
      async (file) =>
        (await WebAssembly.instantiate(readFileSync(file))).instance.exports,
    ),
);
assert.equal(versions.length, 2);

function observe(api) {
  const base = api.memory.grow(1) * 65536;
  const end = api.memory.buffer.byteLength;
  const bytes = new Uint8Array(api.memory.buffer);
  const states = [];
  for (const [dst, a, b] of [
    [base, end - 6, base + 30],
    [base, base + 30, end - 6],
    [end - 6, base + 1, base + 30],
    [base + 2, base + 1, base + 30],
  ]) {
    bytes.set(
      Uint8Array.from({ length: 64 }, (_, i) => 1 + 13 * i),
      base,
    );
    bytes.fill(117, end - 8, end);
    api.prime();
    let trapped = false;
    try {
      api.residual(dst, a, b, -17);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      trapped = true;
    }
    states.push([
      trapped,
      api.vectorHigh(),
      api.laneHigh(),
      bytes.slice(base, base + 64),
      bytes.slice(end - 8, end),
    ]);
  }
  assert.deepEqual(
    states.map((x) => x[0]),
    [true, true, true, false],
  );
  return states;
}

assert.deepEqual(observe(versions[1]), observe(versions[0]));
console.log(
  "Residual fusion preserved scratch words, trapping load order and partial writes.",
);
