import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [oracleFile, ...arguments_] = process.argv.slice(2);
const managed = arguments_[0] === "--managed";
const files = managed ? arguments_.slice(1) : arguments_;
const { instance: { exports: oracle } } = await WebAssembly.instantiate(readFileSync(oracleFile));
if (files.some(file => file.endsWith("/words-packed.wasm"))) {
  assert.equal(typeof oracle.packedWordClasses, "function");
  assert.equal(typeof oracle.packNibbles, "function");
}
const variants = await Promise.all(files.map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("abort"); } },
  });
  const base = managed ? api.__pin(api.__new(2 * 65536, 1)) : api.memory.grow(2) * 65536;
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
function checkEscapeMask(mask) {
  for (const carried of [false, true]) {
    const expected = oracleMask(mask, carried);
    assert.equal(BigInt.asUintN(64, oracle.escapedFollowers(mask, carried)), expected);
    assert.equal(BigInt.asUintN(64, oracle.subtractedFollowers(mask, carried)), expected);
  }
}
for (let j = 0; j < 65536; j++) {
  checkEscapeMask((BigInt(j) << 48n) | BigInt(j));
}
for (const mask of [0n, 0xffffffffffffffffn, 0xfffffffffffffffen, 0x7fffffffffffffffn]) {
  checkEscapeMask(mask);
}
let maskState = 217n;
for (let j = 0; j < 4096; j++) {
  maskState = BigInt.asUintN(64, 6364136223846793005n * maskState + 1442695040888963407n);
  checkEscapeMask(maskState);
}
const markers = [34, 92, 91, 93];
for (let lane = 0; lane < 4; lane++) {
  const codes = markers.slice();
  for (let code = 0; code <= 0xffff; code++) {
    codes[lane] = code;
    let word = 0n;
    for (let i = 0; i < 4; i++) word |= BigInt(codes[i]) << BigInt(16 * i);
    let expected = 0n;
    for (let i = 0; i < 4; i++) {
      const folded = i >= 2;
      for (let j = 0; j < 4; j++) {
        if ((folded ? codes[j] & 0xffdf : codes[j]) === markers[i]) {
          expected |= 1n << BigInt(16 * i + j);
        }
      }
    }
    assert.equal(BigInt.asUintN(64, oracle.wordClasses(word)), expected);
    if (oracle.packedWordClasses) {
      let compact = 0n;
      for (let i = 0n; i < 4n; i++) compact |= ((expected >> (16n * i)) & 15n) << (4n * i);
      assert.equal(oracle.packedWordClasses(word), compact);
    }
  }
}
if (oracle.packNibbles) {
  // Exhaust the selected nibble from each halfword. Other class nibbles
  // are set to ones so a bad mask cannot accidentally pass.
  for (let value = 0n; value <= 65535n; value++) {
    const input = (value & 0xfn) | ((value & 0xf0n) << 12n) |
      ((value & 0xf00n) << 24n) | ((value & 0xf000n) << 36n);
    for (const shift of [0n, 4n, 8n, 12n]) {
      const group = (input << shift) | (0xffffffffffffffffn ^ (0x000f000f000f000fn << shift));
      assert.equal(oracle.packNibbles(BigInt.asIntN(64, group), Number(shift)), value);
    }
  }
}

function scan(text, options = {}) {
  const bytes = Buffer.from(text, "utf16le");
  const length = options.length ?? bytes.length;
  let plain;
  for (const [i, { api, base, file }] of variants.entries()) {
    const capacity = api.memory.buffer.byteLength;
    const pointer = options.edge ? capacity - bytes.length : base + 3;
    new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes);
    let result;
    try {
      const end = api.scan(pointer, length);
      result = end === 0 ? 0 : end - pointer;
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    if (!managed) assert.equal(api.memory.buffer.byteLength, capacity, file + " grew memory during scan");
    if (i === 0) {
      plain = result;
      if (options.expected !== undefined) assert.equal(plain, options.expected);
    } else assert.equal(result, plain, file + " for " + JSON.stringify(text.slice(0, 80)));
  }
}
if (files.some(file => file.endsWith("/auto-lut.wasm"))) {
  const prefix = "[[" + "0,".repeat(29);
  const quoted = '["' + "a".repeat(61);
  const slashRun = "\\".repeat(3);
  for (let low = 0; low < 256; ++low) {
    for (const high of [0, 1, 127, 128, 255]) {
      const unit = String.fromCharCode((high << 8) | low);
      scan(prefix + unit + '],"abcd' + unit + '""],null]' + "x".repeat(80));
      scan(quoted + unit + slashRun + '"x"]' + "a".repeat(64));
    }
  }
}
for (let lane = 0; lane < 16; lane++) {
  const prefix = "x".repeat(lane);
  for (const ending of ['"', '\\"x"', "\\", "\u8009", "\u0009", "]", "}", ",", " "]) {
    for (const text of ['"' + prefix + ending + "xxxxxxxx", prefix + ending + "xxxxxxxx"]) {
      scan(text);
      if (!managed) {
        scan(text, { edge: true });
        scan(text, { edge: true, length: text.length * 2 + 18 });
      }
    }
  }
}
for (let prefix = 0; prefix < 140; prefix++) {
  for (const run of [0, 1, 2, 3, 4, 61, 62, 63, 64, 65, 128, 129]) {
    for (const before of ['["', "[", '[{},["', '[{},"']) {
      const text = before + "a".repeat(prefix) + "\\".repeat(run) + '"[{}]"{}]' + "[]".repeat(85);
      scan(text);
      if (!managed) {
        scan(text, { edge: true });
        scan(text, { edge: true, length: text.length * 2 + 50 });
      }
    }
  }
}
for (let lane = 0; lane < 64; lane++) {
  const padding = "a".repeat(63 + lane);
  for (const text of ['["' + padding + '"]', '["' + padding + ']' + "a".repeat(64) + '"]']) {
    scan(text + " ".repeat(128), { expected: text.length * 2 });
  }
}
if (files.some(file => /\/auto-half(?:-tail|-prefix(?:-first|-select)?)?\.wasm$/.test(file))) {
  for (let units = 30; units <= 67; ++units) {
    const text = '["' + "x".repeat(units - 4) + '"]';
    scan(text, { expected: 2 * units });
    if (!managed) scan(text, { edge: true, expected: 2 * units });
  }
  // A 32-unit window could find the close before the original 64-unit
  // scanner traps on its last load. The short loop guards the supplied span.
  if (!managed) scan("[0]" + " ".repeat(37), { edge: true, length: 132, expected: "trap" });
  for (const root of ["[]", "{}", "[}", "{]"]) {
    const text = root + " ".repeat(70);
    scan(text, { expected: 4 });
    if (!managed) scan(text, { edge: true, length: 2 * text.length + 128, expected: 4 });
    if (!managed) scan(root + " ".repeat(38), { edge: true, length: 132, expected: "trap" });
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

// Dense brackets exercise both the bytes skipped by the bound and the exact
// first close within a byte. Tail text must not move the returned root end.
for (let lane = 0; lane < 64; lane++) {
  const prefix = '"' + "x".repeat(lane) + '",';
  for (const inner of ["[]".repeat(64), "[".repeat(48) + "]".repeat(48),
    "[{}],".repeat(24) + "[]", "[0],".repeat(26) + "[]"]) {
    const text = "[" + prefix + inner + "]";
    scan(text + "[]".repeat(72), { expected: text.length * 2 });
    if (!managed) scan(text + "[]".repeat(72), { edge: true, expected: text.length * 2 });
  }
}

console.log(managed
  ? "Structural scanners agreed on odd runs, malformed quotes, and root ends in pinned buffers."
  : "Structural scanners agreed on odd runs, malformed quotes, root ends, and memory traps.");
