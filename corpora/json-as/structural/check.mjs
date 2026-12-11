import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [oracleFile, ...files] = process.argv.slice(2);
const { instance: { exports: oracle } } = await WebAssembly.instantiate(readFileSync(oracleFile));
const variants = await Promise.all(files.map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("abort"); } },
  });
  const base = api.memory.grow(2) * 65536;
  return { api, base, file };
}));
assert.ok(variants.length > 1);
function oracleMask(mask, carried) {
  let expected = 0n;
  for (let i = 0n; i < 64n; i++) {
    if (mask & (1n << i)) carried = !carried;
    else {
      if (carried) expected |= 1n << i;
      carried = false;
    }
  }
  return expected;
}
for (let j = 0; j < 65536; j++) {
  const mask = (BigInt(j) << 48n) | BigInt(j);
  for (const carried of [false, true]) {
    const expected = oracleMask(mask, carried);
    assert.equal(BigInt.asUintN(64, oracle.escapedFollowers(mask, carried)), expected);
  }
}
for (const mask of [0n, 0xffffffffffffffffn, 0xfffffffffffffffen, 0x7fffffffffffffffn]) {
  for (const carried of [false, true])
    assert.equal(BigInt.asUintN(64, oracle.escapedFollowers(mask, carried)), oracleMask(mask, carried));
}

function scan(text, options = {}) {
  const bytes = Buffer.from(text, "utf16le");
  const length = options.length ?? bytes.length;
  let plain;
  for (const [i, { api, base, file }] of variants.entries()) {
    const pointer = options.edge ? api.memory.buffer.byteLength - bytes.length : base + 3;
    new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes);
    let result;
    try {
      const end = api.scan(pointer, length);
      result = end === 0 ? 0 : end - pointer;
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    if (i === 0) {
      plain = result;
      if (options.expected !== undefined) assert.equal(plain, options.expected);
    } else assert.equal(result, plain, file + " for " + JSON.stringify(text.slice(0, 80)));
  }
}
for (let prefix = 0; prefix < 140; prefix++) {
  for (const run of [0, 1, 2, 3, 4, 61, 62, 63, 64, 65, 128, 129]) {
    for (const before of ['["', "[", '[{},["', '[{},"']) {
      const text = before + "a".repeat(prefix) + "\\".repeat(run) + '"[{}]"{}]' + "[]".repeat(85);
      scan(text);
      scan(text, { edge: true });
      scan(text, { edge: true, length: text.length * 2 + 50 });
    }
  }
}
let state = 217;
const alphabet = ['"', "{", "}", "[", "]", "\\", " ", "a", "Ж", "\ud800", "\uffff", "\u0000"];
for (let j = 0; j < 1600; j++) {
  const text = "[" + Array.from({ length: 540 + (j % 31) }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return alphabet[(state >>> 16) % alphabet.length];
  }).join("");
  scan(text);
}
for (const text of [
  JSON.stringify(Array.from({ length: 1400 }, () => 'quotes " slash \\ and braces {}[]')),
  JSON.stringify(Array.from({ length: 1400 }, (_, i) => [i, JSON.stringify(i)])),
]) scan(text + "  [0]", { expected: text.length * 2 });

console.log("Structural scanners agreed on odd runs, malformed quotes, root ends, and memory traps.");
