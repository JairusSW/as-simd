import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const [mode, arch, engine, input, results = `build/threshold/${arch}-${engine}/results`] = process.argv.slice(2);
assert.ok(["build", "measure", "report"].includes(mode));
assert.ok(["arm64", "x64"].includes(arch));
assert.ok(["v8", "jsc"].includes(engine));
const out = `build/threshold/${arch}-${engine}`;
const profiles = {
  plain: { source: "app" },
  hand: { source: "hand" },
  default: { source: "app", transform: {} },
  "inline-constants": { source: "app", transform: { AS_SIMD_LOOP_CONSTANTS: "0" } },
  "end-cursor": { source: "app", transform: { AS_SIMD_STORE_SENTINEL: "unary" } },
  "split-control": { source: "corpora/cohort/threshold-schedules.ts", words: "0" },
  mixed: { source: "corpora/cohort/threshold-schedules.ts", words: "2" },
  swar: { source: "corpora/cohort/threshold-schedules.ts", words: "4" },
};
const wasm = profile => `${out}/${profile}.wasm`;
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const asc = "node_modules/.bin/asc";
const comparisons = [
  ["plain", "default"], ["hand", "default"], ["default", "inline-constants"],
  ["default", "end-cursor"], ["split-control", "mixed"], ["split-control", "swar"],
];
const roundBytes = 134217728;

if (mode === "build") {
  mkdirSync(out, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
  const sources = { app: "applications", hand: "handwritten" };
  for (const [tag, source] of Object.entries(sources))
    writeFileSync(`${out}/${tag}.ts`, `export { thresholdImage } from "../../../corpora/${source}/buffers";\n`);
  for (const [profile, { source, transform, words }] of Object.entries(profiles)) {
    execFileSync(asc, [
      source in sources ? `${out}/${source}.ts` : source, "--config", "none", "--enable", "simd", "-O3", "--exportRuntime",
      ...(transform ? ["--transform", "./transform"] : []),
      ...(words === undefined ? [] : ["--use", `GP_BLOCKS=${words}`]), "-o", wasm(profile),
    ], { env: { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, ...transform } });
  }
  for (const test of ["corpora/check.mjs", "corpora/stream-order/traps.mjs"])
    execFileSync(process.execPath, [test, ...(test.includes("traps") ? ["--large-groups"] : []),
      ...Object.keys(profiles).map(wasm)], { stdio: "inherit" });
  const adjacent = Uint8Array.from({ length: 2 * 65536 }, (_, i) =>
    i & 1 ? (i >> 1) & 255 : i >> 9);
  const expected = adjacent.map(byte => byte > 95 ? 255 : 0);
  for (const profile of Object.keys(profiles)) {
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(wasm(profile)), {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    const base = api.memory.grow(4) * 65536;
    const memory = new Uint8Array(api.memory.buffer);
    memory.set(adjacent, base);
    api.thresholdImage(base + adjacent.length, base, 0, adjacent.length / 16);
    assert.deepEqual(memory.slice(base + adjacent.length), expected, profile);
  }
  const sha256 = Object.fromEntries(Object.keys(profiles).map(name => [name, digest(wasm(name))]));
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const compiler = execFileSync(asc, ["--version"], { encoding: "utf8" }).trim();
  writeFileSync(`${out}/manifest.json`, JSON.stringify({ arch, engine, commit, compiler, sha256 }, null, 2) + "\n");
} else {
  const inputSha256 = digest(input);
  const manifest = JSON.parse(readFileSync(`${out}/manifest.json`, "utf8"));
  assert.equal(manifest.arch, arch);
  assert.equal(manifest.engine, engine);
  for (const profile of Object.keys(profiles)) assert.equal(manifest.sha256[profile], digest(wasm(profile)));
  if (mode === "measure") mkdirSync(results, { recursive: true });
  for (const size of [65536, 1048576]) {
    for (const [baseline, candidate] of comparisons) {
      const rates = [];
      for (const order of ["forward", "reverse"]) {
        const pair = order === "forward" ? [baseline, candidate] : [candidate, baseline];
        const receipt = `${results}/${size}-${baseline}-${candidate}-${order}.jsonl`;
        if (mode === "measure") {
          writeFileSync(receipt, execFileSync(engine === "jsc" ? "bun" : "node", [
            "corpora/applications/run.mjs", ...pair.map(wasm), input, String(size), String(roundBytes),
          ]));
          continue;
        }
        const bytes = existsSync(receipt) ? readFileSync(receipt) : gunzipSync(readFileSync(receipt + ".gz"));
        const row = JSON.parse(bytes);
        assert.equal(row.name, "thresholdImage");
        assert.equal(row.arch, arch);
        assert.equal(row.engine, engine === "jsc" ? "JavaScriptCore" : "V8");
        assert.equal(row.length, size);
        assert.equal(row.callsPerRound * size, roundBytes);
        assert.equal(row.inputSha256, inputSha256);
        assert.deepEqual(row.moduleSha256, pair.map(name => manifest.sha256[name]));
        assert.equal(row.samples.length, 9);
        const mibps = [0, 1].map(i => {
          const elapsed = row.samples.map(sample => sample[i]).sort((a, b) => a - b);
          assert.ok(elapsed.every(ms => Number.isFinite(ms) && ms > 0));
          return (roundBytes / 1048576) * 1000 / elapsed[4];
        });
        rates.push(order === "forward" ? mibps : mibps.reverse());
      }
      if (mode === "report") {
        const [before, after] = [0, 1].map(i => Math.sqrt(rates[0][i] * rates[1][i]));
        console.log(JSON.stringify({ arch, engine, size, baseline, candidate, before, after, ratio: after / before }));
      }
    }
  }
}
