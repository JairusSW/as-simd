import { createHash } from "node:crypto";
import { cpus, loadavg } from "node:os";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const [baseline, candidate, input] = process.argv.slice(2);
const corpus = readFileSync(input);
const length = Number(process.argv[5] ?? 65536);
assert.ok(
  Number.isSafeInteger(length) &&
    length >= 16 &&
    length % 16 === 0 &&
    length <= 0x10000000,
  "choose a vector-aligned byte length up to 256 MiB",
);
const roundBytes = Number(process.argv[6] ?? 33554432);
assert.ok(Number.isSafeInteger(roundBytes) && roundBytes > 0);
const callsPerRound = Math.max(1, Math.floor(roundBytes / length));
assert.ok(corpus.length, "the benchmark payload is empty");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function snapshot(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
}
const processes = snapshot("ps", ["-A", "-o", "pcpu=,comm="])
  ?.split("\n")
  .map((line) => line.trim().match(/^([\d.]+)\s+(.+)$/))
  .filter(Boolean)
  .map(([, cpu, command]) => ({
    cpu: Number(cpu),
    command: command.split("/").pop(),
  }))
  .sort((a, b) => b.cpu - a.cpu)
  .slice(0, 8);
const provenance = {
  started: new Date().toISOString(),
  loadAverage: loadavg(),
  processes,
  power:
    process.platform === "darwin"
      ? snapshot("pmset", ["-g", "batt"])
      : undefined,
  cpu: cpus()[0].model,
  node: process.version,
  v8: process.versions.v8,
  inputSha256: hash(corpus),
  moduleSha256: [],
};
const variants = [];
for (const path of [baseline, candidate]) {
  const wasm = readFileSync(path);
  provenance.moduleSha256.push(hash(wasm));
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const exports = instance.exports;
  const capacity = 4 * length + 65536;
  const base = exports.__new
    ? exports.__pin(exports.__new(capacity, 1))
    : exports.memory.grow(Math.ceil(capacity / 65536)) * 65536;
  const view = () => new Uint8Array(exports.memory.buffer, base, capacity);
  const bytes = view();
  for (let i = 0; i < length * 2 + 16; i++)
    bytes[i] = corpus[i % corpus.length];
  variants.push({ exports, base, view });
}
for (const [name, fn] of Object.entries(variants[0].exports)) {
  if (typeof fn !== "function" || name.startsWith("__")) continue;
  const calls = variants.map(({ exports, base }) =>
    fn.length === 2
      ? () => exports[name](base, length / 16)
      : () =>
          exports[name](
            base + length * 3,
            base,
            base + length + 16,
            length / 16,
          ),
  );
  const outputs = variants.map(({ view }, i) => {
    view().fill(0, length * 3);
    return [calls[i](), view().slice(length * 3, length * 4)];
  });
  assert.deepEqual(outputs[0], outputs[1], name);
  const samples = [];
  for (let round = -2; round < 9; round++) {
    const elapsed = [];
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let k = 0; k < callsPerRound; k++) calls[i]();
      elapsed[i] = performance.now() - start;
    }
    if (round >= 0) samples.push(elapsed);
  }
  const ratios = samples.map(([a, b]) => a / b).sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      name,
      arch: process.arch,
      length,
      callsPerRound,
      ...provenance,
      median: ratios[4],
      samples,
    }),
  );
}
