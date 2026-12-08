import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modules = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: e } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  return { e, base: e.__pin(e.__new(16384, 1)) };
}));

function observe(kind, input, outputBytes, { e, base }) {
  const entry = Number(e.UTF8_BIG_INDEX_PTR.value) + 2 * 0x888;
  const shuffle = Number(e.SHUF_UTF8_PTR.value) + 16 * 0xd0;
  const memory = new DataView(e.memory.buffer);
  const bytes = new Uint8Array(e.memory.buffer);
  const goodEntry = memory.getUint16(entry, true);
  const goodShuffle = bytes.slice(shuffle, shuffle + 16);
  const dst = kind === "overlap" ? shuffle + 7 : base + 4096;
  const previous = bytes.slice(dst, dst + outputBytes);
  if (kind !== "overlap") bytes.fill(0, dst, dst + outputBytes);
  if (kind === "entry") memory.setUint16(entry, 0x0cd1, true);
  if (kind === "shuffle") bytes[shuffle] = 0;
  const units = e.utf8_to_utf16le(base, input.length, dst);
  const result = { units, output: bytes.slice(dst, dst + outputBytes) };
  bytes.set(previous, dst);
  memory.setUint16(entry, goodEntry, true);
  bytes.set(goodShuffle, shuffle);
  return result;
}

for (const heading of ["", "a".repeat(512)]) {
  const text = heading + "𐐷🎵🚀𠮷𝄞".repeat(64);
  const input = Buffer.from(text);
  const expected = Buffer.from(text, "utf16le");
  for (const { e, base } of modules) {
    new Uint8Array(e.memory.buffer, base, input.length).set(input);
  }
  for (const kind of ["control", "entry", "shuffle", "overlap"]) {
    const [baseline, ...tested] = modules.map(module => observe(kind, input, expected.length, module));
    for (const optimized of tested) assert.deepEqual(optimized, baseline, kind);
    if (kind === "control") assert.deepEqual(Buffer.from(baseline.output), expected);
    else assert.notDeepEqual(Buffer.from(baseline.output), expected);
  }
}
console.log("The automatic prefix preserved the decoder's behavior when lookup data was changed or aliased.");
