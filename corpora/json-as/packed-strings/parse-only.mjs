import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { hostSnapshot } from "../../host-snapshot.mjs";

const [inputPath, first, second] = process.argv.slice(2);
if (!inputPath || !first || !second) throw Error("Pass a payload and two model modules.");
const paths = [first, second];
const source = readFileSync(inputPath);
const encoded = Buffer.from(source.toString(), "utf16le");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const hashes = [];
const variants = paths.map(path => {
  const bytes = readFileSync(path);
  hashes.push(hash(bytes));
  const api = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { abort() { throw Error("abort"); } },
  }).exports;
  const input = api.__pin(api.__new(encoded.length, 2));
  new Uint8Array(api.memory.buffer, input, encoded.length).set(encoded);
  const retained = new Uint32Array(8);
  let index = 0;
  return () => {
    if (retained[index]) api.__unpin(retained[index]);
    retained[index] = api.__pin(api.parse(input));
    index = (index + 1) & 7;
  };
});
for (const run of variants) for (let i = 0; i < 64; i++) run();
const calls = Math.max(8, Math.min(64, Math.ceil(8388608 / encoded.length)));
const samples = [];
for (let round = 0; round < 9; round++) {
  const values = [];
  for (const i of round % 2 ? [1, 0] : [0, 1]) {
    const start = performance.now();
    for (let k = 0; k < calls; k++) variants[i]();
    values[i] = performance.now() - start;
  }
  samples.push(values);
}
console.log(JSON.stringify({
  ...hostSnapshot(), arch: process.arch, phase: "parse", inputSha256: hash(source),
  moduleSha256: hashes, calls, samples, median: samples.map(([a, b]) => a / b).toSorted((a, b) => a - b)[4],
}));
