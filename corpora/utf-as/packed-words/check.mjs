import assert from "node:assert/strict";
import { isUtf8 } from "node:buffer";
import { readFileSync } from "node:fs";

class AssemblyScriptAbort extends Error {}

async function load({ path, module }) {
  const { exports: api } = await WebAssembly.instantiate(module, {
    env: { abort() { throw new AssemblyScriptAbort("AssemblyScript abort"); } },
  });
  const ptr = api.memory.grow(2) * 65536 + 3;
  return { api, ptr, path, memory: () => new Uint8Array(api.memory.buffer) };
}
const modules = await Promise.all(process.argv.slice(2).map(async path =>
  ({ path, module: await WebAssembly.compile(readFileSync(path)) })));
const [plain, ...optimized] = await Promise.all(modules.map(load));
assert.ok(optimized.length);
const near = [0, 6, 7, 14, 15, 30, 31, 62, 63, 64, 126, 127];
const bytes = Buffer.alloc(160, 65);
for (const at of near) {
  for (let pair = 0; pair < 65536; pair++) {
    bytes[at] = pair >>> 8;
    bytes[at + 1] = pair & 255;
    const valid = isUtf8(bytes);
    for (const { api, ptr, memory } of optimized) {
      memory().set(bytes, ptr);
      assert.equal(!!api.validateUtf8(ptr, bytes.length), valid);
    }
  }
  bytes.fill(65);
}

// Complete three- and four-byte sequences expose prefix-case mistakes
// independently of the invalid-length result for an isolated byte pair.
for (const at of near) {
  for (let lead = 0xc0; lead <= 0xff; lead++) {
    const width = lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
    for (let next = 0; next < 256; next++) {
      bytes[at] = lead;
      bytes[at + 1] = next;
      bytes.fill(0x80, at + 2, at + width);
      const valid = isUtf8(bytes);
      for (const { api, ptr, memory } of optimized) {
        memory().set(bytes, ptr);
        assert.equal(!!api.validateUtf8(ptr, bytes.length), valid, `${at}/${lead}/${next}`);
      }
    }
    bytes.fill(65, at, at + width);
  }
}

for (let first = 0; first < 0x110000; first += 4096) {
  const points = [];
  for (let code = first; code < Math.min(first + 4096, 0x110000); code++)
    if (code < 0xd800 || code >= 0xe000) points.push(code);
  const input = Buffer.from(String.fromCodePoint(...points));
  assert.ok(isUtf8(input));
  for (const { api, ptr, memory } of optimized) {
    memory().set(input, ptr);
    assert.equal(!!api.validateUtf8(ptr, input.length), true);
  }
}

function checkScratch(input, length = input.length, atEnd = false, probes = [plain, ...optimized], trap = false) {
  const outputs = probes.map(({ api, ptr, memory }) => {
    const scratch = api.scratchPointer();
    const target = atEnd ? memory().length - input.length : ptr;
    memory().fill(0x9c, scratch, scratch + 64);
    memory().set(input, target);
    try {
      return [api.validateUtf8(target, length), memory().slice(scratch, scratch + 64)];
    } catch (error) {
      if (error instanceof AssemblyScriptAbort)
        return ["abort", memory().slice(scratch, scratch + 64)];
      if (error instanceof WebAssembly.RuntimeError)
        return ["trap", memory().slice(scratch, scratch + 64)];
      throw error;
    }
  });
  if (trap) assert.equal(outputs[0][0], "trap", `reference accepted ${length} bytes with ${input.length} available`);
  for (const [i, output] of outputs.slice(1).entries())
    assert.deepEqual(output, outputs[0], `${probes[i + 1].path}: ${input.length} accessible bytes, requested ${length}`);
}
for (const len of [63, 64, 65, 66, 79, 80, 81, 95, 127, 128, 129, 191, 192, 193]) {
  for (const at of near.filter(i => i < len)) {
    for (const fragment of [[0xf0, 0x90, 0x80, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xc0, 0xaf]]) {
      const input = Buffer.alloc(len, 65);
      input.set(fragment.slice(0, len - at), at);
      checkScratch(input);
    }
  }
}
// Each of the final three bytes can leave a different continuation mask
// for the next word. An otherwise clean block must still reject that mask.
for (const boundary of [8, 16, 32, 64, 128]) {
  for (const sequence of [[0xc2, 0xa2], [0xe2, 0x82, 0xac], [0xf0, 0x90, 0x80, 0x80]]) {
    for (let pending = 1; pending < sequence.length; pending++) {
      const start = boundary - sequence.length + pending;
      const input = Buffer.alloc(192, 65);
      input.set(sequence, start);
      checkScratch(input);
      for (let lane = 0; lane < pending; lane++) {
        input[boundary + lane] = 65;
        checkScratch(input);
        input[boundary + lane] = sequence[sequence.length - pending + lane];
      }
      input.fill(65, boundary, boundary + pending);
      checkScratch(input);
    }
  }
}
for (const len of [1025, 2049, 4159]) {
  for (const at of [127, 128, 255, 256, 511, 512, len - 3]) {
    // A dirty entry forces the optimizer to resume the wide ASCII scan.
    // The second sequence sits on or near one of its probe boundaries.
    const input = Buffer.alloc(len, 65);
    input.set([0xe2, 0x82, 0xac], 1);
    input.set([0xf0, 0x90, 0x80, 0x80].slice(0, len - at), at);
    const valid = isUtf8(input);
    for (const { api, ptr, memory } of optimized) {
      memory().set(input, ptr);
      assert.equal(!!api.validateUtf8(ptr, len), valid);
    }
    input[at + 1] = 0xff;
    assert.equal(isUtf8(input), false);
    for (const { api, ptr, memory } of optimized) {
      memory().set(input, ptr);
      assert.equal(!!api.validateUtf8(ptr, len), false);
    }
  }
}
for (const len of [64, 65, 128, 191]) {
  const input = Buffer.alloc(len, 65);
  input.set([0xf0, 0x90, 0x80, 0x80]);
  input.set([0xe0, 0xa0, 0x80], 7);
  for (const { api, memory } of optimized) {
    memory().set(input, 0);
    assert.equal(!!api.validateUtf8(0, len), true);
    memory()[8] = 0x9f;
    assert.equal(!!api.validateUtf8(0, len), false);
  }
}
// The document probe admits this input. Wider sequences and malformed
// pairs away from the probe windows must still be checked.
const twoByteDocument = Buffer.from("Приветмир".repeat(5000));
for (const offset of [30, 62, 126, 32766, 65534, twoByteDocument.length - 4]) {
  for (const fragment of [[0xf0, 0x90, 0x80, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xc0, 0xaf]]) {
    const input = Buffer.from(twoByteDocument);
    input.set(fragment, offset);
    const expected = isUtf8(input);
    checkScratch(input, input.length, true);
    for (const { api, ptr, memory } of optimized) {
      memory().set(input, ptr);
      assert.equal(!!api.validateUtf8(ptr, input.length), expected, `two-byte document at ${offset}/${fragment}`);
    }
  }
}
checkScratch(Buffer.alloc(0), 0);
checkScratch(Buffer.alloc(0), -1);
// A portable validator can allocate temporary vectors and grow memory.
// Isolate each out-of-bounds call from every preceding probe.
for (const accessible of [0, 7, 63, 64, 65, 127, 128, 129]) {
  checkScratch(Buffer.alloc(accessible, 65), accessible + 1, true, await Promise.all(modules.map(load)), true);
  checkScratch(Buffer.alloc(accessible, 255), accessible + 20, true, await Promise.all(modules.map(load)), true);
}
console.log("Packed validation matched Node on every adjacent byte pair, complete lead cases and code points, preserving scratch writes and traps.");
