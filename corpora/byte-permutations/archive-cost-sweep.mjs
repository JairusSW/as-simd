import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const suite = process.argv[2] ?? "word-cost-sweep";
assert.ok(suite === "word-cost-sweep" || suite === "word-asymmetric-sweep");
const source = `build/${suite}`;
const destination = `corpora/byte-permutations/results/${suite}`;
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const asc = execFileSync("node_modules/.bin/asc", ["--version"], { encoding: "utf8" }).trim();
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
mkdirSync(destination, { recursive: true });

for (const arch of ["arm64", "x64"]) {
  execFileSync(process.execPath, ["corpora/byte-permutations/report-cost-sweep.mjs", arch, `${source}/${arch}`], { stdio: "pipe" });
  const root = `${source}/${arch}`;
  const maps = JSON.parse(readFileSync(`${root}/maps.json`, "utf8"));
  assert.equal(maps.length, suite === "word-cost-sweep" ? 127 : 32);
  const modules = Object.fromEntries(["v8", "jsc", "wago"].map(engine => [engine,
    Object.fromEntries(["plain", "control", "trial", "auto"].map(profile =>
      [profile, hash(`${root}/${engine}/${profile}.wasm`)]))]));
  const js = readFileSync(`${root}/results/control-v8-forward.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(js.length, maps.length);
  const input = js[0].inputSha256;
  for (const engine of ["v8", "jsc"]) {
    for (const baseline of ["plain", "control"]) {
      for (const order of ["forward", "reverse"]) {
        const rows = readFileSync(`${root}/results/${baseline}-${engine}-${order}.jsonl`, "utf8")
          .trim().split("\n").map(JSON.parse);
        assert.equal(rows.length, maps.length);
        for (const [i, row] of rows.entries()) {
          assert.equal(row.name, maps[i].name);
          assert.equal(row.inputSha256, input);
          assert.deepEqual(row.moduleSha256, order === "forward" ?
            [modules[engine][baseline], modules[engine].trial] :
            [modules[engine].trial, modules[engine][baseline]]);
        }
      }
    }
  }
  for (const order of ["forward", "reverse"]) {
    const rows = readFileSync(`${root}/wago-results/${order}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(rows.length, maps.length * 3);
    for (const row of rows) {
      assert.equal(row.inputSha256, input);
      assert.equal(row.sha256, modules.wago[row.name]);
    }
  }
  const out = `${destination}/${arch}`;
  mkdirSync(out, { recursive: true });
  execFileSync("tar", ["-czf", `${out}/samples.tar.gz`, "-C", root, "maps.json", "results", "wago-results"]);
  const manifest = {
    arch, commit, asc, wagoRevision: "227dfd64ddb3760ae8547eb69a27da38c6cd8676",
    inputSha256: input, mapCount: maps.length, mapsSha256: hash(`${root}/maps.json`),
    modules, samplesSha256: hash(`${out}/samples.tar.gz`),
  };
  writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
}
