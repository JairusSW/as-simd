import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../../host-snapshot.mjs";

const [baseFile, candidateFile, fixture] = process.argv.slice(2);
const payload = readFileSync(fixture);
const doc = JSON.parse(payload);
const fields = [];
function collect(value) {
  if (typeof value === "string") {
    if (value.length > 0 && value.length <= 7 && /^[\x20-\x7f]+$/.test(value) &&
        !value.includes("\\") && !value.includes('"')) fields.push(value);
  } else if (value && typeof value === "object") {
    for (const child of Object.values(value)) collect(child);
  }
}
collect(doc);
assert.ok(fields.length);
const input = Buffer.from(fields.join(""), "utf16le");
const expected = Buffer.from(fields.map(s => '"' + s + '"').join(""), "utf16le");
const sizes = new Uint16Array(fields.map(s => s.length * 2));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const variants = await Promise.all([baseFile, candidateFile].map(async file => {
  const wasm = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("abort"); } },
  });
  const base = api.memory.grow(Math.ceil((input.length + sizes.byteLength + expected.length + 32) / 65536)) * 65536;
  const src = base + 3;
  const table = src + input.length;
  const dst = table + sizes.byteLength + 5;
  const mem = api.memory.buffer;
  new Uint8Array(mem, src, input.length).set(input);
  new Uint16Array(sizes).forEach((n, i) => new DataView(mem).setUint16(table + i * 2, n, true));
  const call = () => api.emitMany(src, table, dst, fields.length);
  assert.equal(call(), dst + expected.length);
  assert.deepEqual(Buffer.from(mem, dst, expected.length), expected);
  return { call, hash: hash(wasm) };
}));
const calls = Math.max(1, Math.floor(4194304 / input.length));
const samples = [];
for (let round = -2; round < 9; round++) {
  const times = [];
  for (const i of round & 1 ? [1,0] : [0,1]) {
    const start = performance.now();
    for (let n = 0; n < calls; n++) variants[i].call();
    times[i] = performance.now() - start;
  }
  if (round >= 0) samples.push(times);
}
console.log(JSON.stringify({
  ...hostSnapshot(), arch: process.arch, inputSha256: hash(payload),
  moduleSha256: variants.map(v => v.hash), size: input.length, calls, strings: fields.length,
  phase: "short", samples,
}));
