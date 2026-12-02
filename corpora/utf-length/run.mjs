import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import { performance } from "node:perf_hooks";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const variants = [];
const fromUtf8 = process.argv.includes("--from-utf8");
for (const file of process.argv
  .slice(2)
  .filter((arg) => arg !== "--from-utf8")) {
  const bytes = readFileSync(file);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(bytes);
  variants.push({
    api,
    base: api.memory.grow(4) * 65536,
    moduleHash: hash(bytes),
  });
}
assert.equal(variants.length, 2);
for (const [kind, seed] of [
  ["ascii", "ASCII plain text "],
  ["bmp", "ÀＢ犬λ文ßœ"],
  ["supplementary", "hi🎶漢🎵!"],
]) {
  const text = seed.repeat(Math.ceil(32768 / seed.length));
  const input = Buffer.from(text, fromUtf8 ? "utf8" : "utf16le");
  const calls = variants.map(({ api, base }) => {
    new Uint8Array(api.memory.buffer, base, input.length).set(input);
    const f = fromUtf8
      ? () => api.utf16_length_from_utf8(base, input.length)
      : () => api.utf8_length_from_utf16(base, text.length);
    assert.equal(f(), fromUtf8 ? text.length : Buffer.byteLength(text));
    return f;
  });
  const samples = [];
  for (let r = -3; r < 15; r++) {
    const times = [];
    for (const i of r % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let k = 0; k < 256; k++) calls[i]();
      times[i] = performance.now() - start;
    }
    if (r >= 0) samples.push(times);
  }
  console.log(
    JSON.stringify({
      kind,
      direction: fromUtf8 ? "utf8-to-utf16" : "utf16-to-utf8",
      arch: process.arch,
      cpu: cpus()[0].model,
      node: process.version,
      v8: process.versions.v8,
      units: text.length,
      callsPerRound: 256,
      inputSha256: hash(input),
      moduleSha256: variants.map((v) => v.moduleHash),
      median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[7],
      samples,
    }),
  );
}
