import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [oracle, fixture] = process.argv.slice(2);
assert.ok(oracle && fixture, "usage: check-softfloat-f16.mjs SOFTFLOAT-ORACLE FLOAT-FIXTURE");
const vectors = JSON.parse(readFileSync(fixture));
const binary16 = 5;

for (const [method, resultWidth, infinity, quietBit] of [
  ["decodeFloats", 4, 0x7f800000, 0x00400000],
  ["encodeFloats", 2, 0x7c00, 0x0200],
  ["checkFloat64Codes", 2, 0x7c00, 0x0200],
]) {
  const cases = vectors.filter(vector => vector.method === method && vector.args[1] === binary16);
  const input = Buffer.concat(cases.map(vector => Buffer.from(vector.input, "base64")));
  const expected = Buffer.concat(cases.map(vector => Buffer.from(vector.expected, "base64")));
  assert.ok(expected.length > 0, `missing binary16 fixture for ${method}`);
  const reference = execFileSync(oracle, [method], { input, maxBuffer: expected.length + 4096 });
  assert.equal(reference.length, expected.length, method);
  const magnitudeMask = resultWidth === 4 ? 0x7fffffff : 0x7fff;
  for (let offset = 0; offset < expected.length; offset += resultWidth) {
    const want = reference.readUIntLE(offset, resultWidth);
    const got = expected.readUIntLE(offset, resultWidth);
    if (got !== want) {
      // The two implementations choose their own NaN signs and payloads.
      const quietNaN = bits => (bits & magnitudeMask) > infinity && (bits & quietBit) !== 0;
      assert.ok(quietNaN(got) && quietNaN(want),
        `${method} result ${offset / resultWidth}: 0x${got.toString(16)} != 0x${want.toString(16)}`);
    }
  }
  console.log(`${method}: ${expected.length / resultWidth} binary16 fixture codes matched Berkeley SoftFloat.`);
}
