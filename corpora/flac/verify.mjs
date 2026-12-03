import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { samples } from "./input.mjs";

const host = process.argv[2],
  candidates = process.argv.slice(3);
assert.ok(["hub", "arm64"].includes(host) && candidates.length);
const hash = (data) => createHash("sha256").update(data).digest("hex");
const wav = readFileSync("corpora/flac/tone.wav");
const dir = "build/corpora/flac/";
const binaries = new Map();
function binary(name) {
  if (!binaries.has(name))
    binaries.set(name, readFileSync(dir + name + ".wasm"));
  return binaries.get(name);
}
const {
  instance: { exports: oracle },
} = await WebAssembly.instantiate(binary("plain"));
const p = oracle.memory.grow(5) * 65536,
  dst = p + 131077;
const cases = [
  [2000, 0],
  [2000, 4],
  [65535, 0],
].map(([n, clear]) => {
  const pcm = samples(wav, n, clear);
  new Uint8Array(oracle.memory.buffer, p, pcm.length).set(pcm);
  const len = oracle.encode(p, n, dst);
  return {
    n,
    clear,
    calls: Math.ceil(8388608 / pcm.length),
    inputSha256: hash(pcm),
    outputSha256: hash(new Uint8Array(oracle.memory.buffer, dst, len)),
  };
});
for (const engine of ["node", "bun"])
  for (const candidate of candidates) {
    const prefix =
      candidate === "auto"
        ? "flac"
        : candidate === "striped-1"
          ? "flac-striped"
          : "flac-" + candidate;
    for (const base of candidate === "auto"
      ? ["plain", "off", "hand", "direct"]
      : candidate === "inlined"
        ? ["reused", "plain", "parallel"]
        : candidate === "reused"
          ? ["packed", "plain", "parallel"]
          : candidate === "packed"
            ? ["permute", "plain", "parallel"]
            : candidate === "permute"
              ? ["swar", "plain"]
              : candidate === "swar"
                ? ["fallback", "plain"]
                : candidate === "parallel"
                  ? ["plain", "rule", "striped-0", "striped-1", "slice-8"]
                  : candidate === "striped-1"
                    ? ["striped-0", "striped-2", "rule", "slice-8"]
                    : candidate === "rule"
                      ? ["plain", "auto", "fold", "slice-8"]
                      : ["plain", "auto"]) {
      const pair = [hash(binary(base)), hash(binary(candidate))];
      for (const order of ["forward", "reverse"]) {
        const path =
          "corpora/results/" +
          [host, prefix, engine, base, order].join("-") +
          ".jsonl";
        const rows = readFileSync(path, "utf8")
          .trim()
          .split("\n")
          .map(JSON.parse);
        assert.equal(rows.length, cases.length);
        for (const [i, row] of rows.entries()) {
          for (const [key, value] of Object.entries(cases[i]))
            assert.equal(row[key], value, path);
          assert.equal(row.arch, host === "hub" ? "x64" : "arm64");
          assert.equal(row.engine, engine === "node" ? "V8" : "JavaScriptCore");
          assert.deepEqual(
            row.moduleSha256,
            order === "forward" ? pair : pair.toReversed(),
          );
          assert.equal(row.samples.length, 9);
          const ratios = row.samples
            .map(([a, b]) => {
              assert.ok(
                Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0,
              );
              return a / b;
            })
            .sort((a, b) => a - b);
          assert.equal(ratios[4], row.median);
        }
      }
    }
  }
console.log(
  host,
  "FLAC timings reproduced their module, input and bitstream hashes.",
);
