import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../../host-snapshot.mjs";

const root = process.argv[2] ?? "build/json-escape-check";
const profiles = process.argv.length > 3 ? process.argv.slice(3) : ["0", "1"];
assert.equal(profiles.length, 2);
const digest = input => createHash("sha256").update(input).digest("hex");
const binaries = profiles.map(name => readFileSync(root + "/" + name + ".wasm"));
const variants = await Promise.all(binaries.map(async wasm => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  return { api, base: api.memory.grow(4) * 65536 };
}));

const documents = {
  paths: String.raw`root\\cache\\index\tOK\n`.repeat(2048),
  unicode: String.raw`name\u003a\t\u03bb, \u00b5\n`.repeat(2048),
  clean: "Unescaped text is still scanned in vector blocks. ".repeat(2048),
};
if (profiles.includes("owned")) documents.adjacent = String.raw`\t\n\r\u03BB\u0000\t\\`.repeat(2048);
for (const [fixture, text] of Object.entries(documents)) {
  const quoted = '"' + text + '"';
  const input = Buffer.from(quoted, "utf16le");
  const expected = Buffer.from(JSON.parse(quoted), "utf16le");
  for (const { api, base } of variants) {
    new Uint8Array(api.memory.buffer, base, input.length).set(input);
    assert.equal(api.skip(base, base + input.length), base + input.length);
    const pointer = api.owned(base, base + input.length);
    const size = new DataView(api.memory.buffer).getUint32(pointer - 4, true);
    assert.deepEqual(Buffer.from(api.memory.buffer, pointer, size), expected);
  }
  for (const method of ["skip", "owned"]) {
    const calls = 64;
    const samples = [];
    for (let round = -4; round < 11; ++round) {
      const ms = [];
      for (const i of round & 1 ? [1, 0] : [0, 1]) {
        const { api, base } = variants[i];
        const start = performance.now();
        for (let j = 0; j < calls; ++j)
          if (!api[method](base, base + input.length)) throw Error("Unexpected rejection");
        ms[i] = performance.now() - start;
      }
      if (round >= 0) samples.push(ms);
    }
    const median = values => values.toSorted((a, b) => a - b)[5];
    const sourceBytes = Buffer.byteLength(quoted);
    const mibps = i => sourceBytes * calls * 1000 / (1048576 * median(samples.map(pair => pair[i])));
    console.log(JSON.stringify({ fixture, method, arch: process.arch, ...hostSnapshot(), calls, sourceBytes, inputSha256: digest(input), profiles,
      moduleSha256: binaries.map(digest), baselineMiBps: mibps(0), packedMiBps: mibps(1),
      pairedRatio: median(samples.map(([oldMs, newMs]) => oldMs / newMs)), samples }));
  }
}
