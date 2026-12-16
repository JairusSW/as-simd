import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reportStreams } from "../report-paired-streams.mjs";

const [dir, build] = process.argv.slice(2);
const plain = new WebAssembly.Module(readFileSync(build + "/v8/plain.wasm"));
const kernels = WebAssembly.Module.exports(plain)
  .filter(({ kind, name }) => kind === "function" && !name.startsWith("__"))
  .map(({ name }) => name);
assert.equal(kernels.length, 24);
reportStreams(dir, {
  baselines: ["plain", "control", "hand"],
  candidates: ["forward", "end", "relative"],
  kernels,
  profiles: ["plain", "control", "hand", "forward", "end", "relative"],
  build,
});
