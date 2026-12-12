import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profiles } from "./profiles.mjs";
import { fourBlockStream } from "./stream4.mjs";

const [arch, checkout = "../as-chacha20poly1305"] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const fixture = "corpora/chacha20-poly1305";
const root = `build/chacha20-poly1305/${arch}`;
const revision = "75a7a23255ee3f752988ba1a508672c154163b70";
const archive = execFileSync("git", ["-C", checkout, "archive", revision, "assembly", "common"]);
const entry = readFileSync(join(fixture, "entry.ts"));
const core = readFileSync(join(fixture, "core.ts"), "utf8");
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));

for (const engine of ["v8", "jsc", "wago"]) {
  const dir = join(root, engine);
  for (const name of profiles) {
    const work = join(dir, name);
    const upstream = join(work, "upstream");
    mkdirSync(upstream, { recursive: true });
    execFileSync("tar", ["-xf", "-", "-C", upstream], { input: archive });
    const wasm = join(dir, name + ".wasm");
    const source = join(work, "entry.ts");
    writeFileSync(source, entry);
    const simd = !["stock", "scalar-words"].includes(name);
    if (simd) {
      const file = join(upstream, "assembly/chacha20.ts");
      const original = readFileSync(file, "utf8");
      const start = original.indexOf("function core(");
      const end = original.indexOf("function incrementCounter(", start);
      assert.ok(start >= 0 && end > start);
      const single = original.slice(0, start) + core + "\n" + original.slice(end);
      writeFileSync(file, name.endsWith("4") ? fourBlockStream(single) : single);
    }

    const transform = ["control", "words", "scalar-words", "words4"].includes(name);
    const args = [
      source, "--config", "none", "--enable", "bulk-memory", ...(simd ? ["--enable", "simd"] : []),
      ...(transform ? ["--transform", "./transform"] : []), "-O3", "-o", wasm,
    ];
    const target = { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    execFileSync("node_modules/.bin/asc", args, { stdio: "inherit", env: {
      ...target, AS_SIMD_POLY1305_WORDS: name.includes("words") ? "1" : "0",
    } });
    const selected = arch === "arm64" && engine !== "wago" ? name.includes("words") : name === "control";
    if (selected) {
      const defaults = join(dir, name + "-default.wasm");
      execFileSync("node_modules/.bin/asc", [...args.slice(0, -1), defaults], { stdio: "inherit", env: target });
      assert.deepEqual(readFileSync(defaults), readFileSync(wasm));
    }
  }
  assert.notDeepEqual(readFileSync(join(dir, "control.wasm")), readFileSync(join(dir, "words.wasm")));
  execFileSync("node", [join(fixture, "run.mjs"), dir, "check"], { stdio: "inherit" });
}
execFileSync("node", [join(fixture, "check-source.mjs"), join(root, "v8/words/upstream")], { stdio: "inherit" });
