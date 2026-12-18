import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [nativePath, portablePath, priorPath] = process.argv.slice(2);
assert.ok(nativePath && portablePath, "pass native and portable scratch-entry modules, then an optional prior portable module");
class AssemblyScriptAbort extends Error {}
const page = 65536;
const cases = [
  { available: 0, length: 1 },
  { available: 7, length: 8, dirty: 0 },
  { available: 8, length: 9 },
  { available: 8, length: 9, dirty: 0 },
  { available: 10, length: 11, dirty: 8 },
  { available: 12, length: 16 },
  { available: 12, length: 17 },
  { available: 63, length: 64 },
  { available: 64, length: 65 },
  { available: 64, length: 65, dirty: 63, byte: 0xc2 },
  { available: 64, length: 65, dirty: 62, byte: 0xe2 },
  { available: 64, length: 65, dirty: 61, byte: 0xf0 },
  { available: 64, length: 65, dirty: 61, byte: 0xef },
  { available: 127, length: 128 },
  { available: 128, length: 148, dirty: 0 },
  { available: 128, length: 0x7fffffc0 },
  { available: 0, length: 4, ptr: 0xfffffff0 },
  { available: 0, length: 32, ptr: 0xfffffff0 },
];

async function load(file) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new AssemblyScriptAbort("AssemblyScript abort"); } },
  });
  api.memory.grow(2);
  return { api, scratch: api.scratchPointer() };
}

function probe({ api, scratch }, test) {
  const memory = new Uint8Array(api.memory.buffer);
  const initialSize = memory.length;
  const ptr = test.ptr ?? initialSize - test.available;
  if (test.available) memory.fill(65, ptr);
  if (test.dirty !== undefined) memory[ptr + test.dirty] = test.byte ?? 255;
  memory.fill(0x9c, scratch, scratch + 64);
  let verdict;
  try {
    verdict = api.validateUtf8(ptr, test.length);
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) verdict = "trap";
    else if (error instanceof AssemblyScriptAbort) verdict = "abort";
    else throw error;
  }
  const after = new Uint8Array(api.memory.buffer);
  return {
    verdict,
    scratch: after.slice(scratch, scratch + 64),
    pagesAdded: (after.length - initialSize) / page,
  };
}

const native = await load(nativePath);
const portable = await load(portablePath);
const expected = cases.map(test => probe(native, test));
assert.ok(expected.every(result => result.verdict === "trap" && result.pagesAdded === 0));
assert.ok(expected.some(result => result.scratch.every(byte => byte === 0)));
assert.ok(expected.some(result => result.scratch.every(byte => byte === 0x9c)));

// Reusing the instance is deliberate. Temporary boxes could grow linear
// memory during one of the old out-of-bounds calls and defeat its trap.
for (let repeat = 0; repeat < 256; ++repeat)
  for (let i = 0; i < cases.length; ++i)
    assert.deepEqual(probe(portable, cases[i]), expected[i], JSON.stringify(cases[i]));

if (priorPath) {
  const prior = await load(priorPath);
  let calls = 0, grew = 0, returned = 0, aborted = false;
  // Avoid the signed-overflow case in an older validator after its
  // allocator has had a chance to make the span partially readable.
  const typical = cases.filter(test => test.length < 1024 && test.ptr === undefined);
  oldValidator: for (let repeat = 0; repeat < 256; ++repeat) {
    for (const test of typical) {
      const result = probe(prior, test);
      ++calls;
      grew += Number(result.pagesAdded !== 0);
      if (result.verdict === "abort") {
        aborted = true;
        break oldValidator;
      }
      returned += Number(result.verdict !== "trap");
    }
  }
  console.log(JSON.stringify({ priorCalls: calls, grew, returned, aborted }));
}
console.log(`Portable validation preserved native traps and scratch writes throughout ${256 * cases.length} calls on one instance.`);
