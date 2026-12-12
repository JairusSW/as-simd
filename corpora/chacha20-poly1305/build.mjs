import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profiles } from "./profiles.mjs";
import { fourBlockStream } from "./stream4.mjs";

const [arch, checkout = "../as-chacha20poly1305", suite = "manual"] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(["manual", "auto", "pipeline", "tails", "seal", "dispatch"].includes(suite));
const fixture = "corpora/chacha20-poly1305";
const root = `build/chacha20-poly1305/${suite === "manual" ? "" : suite + "-"}${arch}`;
const revision = "75a7a23255ee3f752988ba1a508672c154163b70";
const archive = execFileSync("git", ["-C", checkout, "archive", revision, "assembly", "common"]);
const entry = readFileSync(join(fixture, "entry.ts"));
const core = readFileSync(join(fixture, "core.ts"), "utf8");
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const names = profiles(suite);
const sharedSource = ["tails", "seal", "dispatch"].includes(suite);

for (const engine of ["v8", "jsc", "wago"]) {
  const dir = join(root, engine);
  for (const name of names) {
    const work = join(dir, sharedSource ? "source" : name);
    const upstream = join(work, "upstream");
    mkdirSync(upstream, { recursive: true });
    execFileSync("tar", ["-xf", "-", "-C", upstream], { input: archive });
    const wasm = join(dir, name + ".wasm");
    const source = join(work, "entry.ts");
    writeFileSync(source, entry);
    const simd = !["stock", "scalar-words"].includes(name);
    const dispatch = name.startsWith("aead-") ? name.slice(5) : "";
    const open = suite === "seal" || dispatch ? "interleave-tail" : name.startsWith("open-") ? name.slice(5) : undefined;
    const seal = dispatch ? "interleave" : name.startsWith("seal-") ? name.slice(5) : "0";
    if (simd && !name.startsWith("auto-") && !open) {
      const file = join(upstream, "assembly/chacha20.ts");
      const original = readFileSync(file, "utf8");
      const start = original.indexOf("function core(");
      const end = original.indexOf("function incrementCounter(", start);
      assert.ok(start >= 0 && end > start);
      const single = original.slice(0, start) + core + "\n" + original.slice(end);
      writeFileSync(file, name.endsWith("4") ? fourBlockStream(single) : single);
    }

    const transform = !!open || ["control", "words", "scalar-words", "words4", "auto-stream", "auto-both"].includes(name);
    const args = [
      source, "--config", "none", "--enable", "bulk-memory", ...(simd ? ["--enable", "simd"] : []),
      ...(transform ? ["--transform", "./transform"] : []), "-O3", "-o", wasm,
    ];
    const target = { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    execFileSync("node_modules/.bin/asc", args, { stdio: "inherit", env: {
      ...target, AS_SIMD_POLY1305_WORDS: open || name.includes("words") || name === "auto-both" ? "1" : "0",
      AS_SIMD_CHACHA20_STREAM: open || name.startsWith("auto-") ? "1" : "0",
      AS_SIMD_AEAD_OPEN: open ?? "0", AS_SIMD_AEAD_SEAL: seal,
      AS_SIMD_AEAD_DISPATCH: dispatch || "inner",
    } });
    const armJs = arch === "arm64" && engine !== "wago";
    const selected = suite === "dispatch" ? arch === "arm64" && name === "aead-copy" :
      suite === "seal" ? armJs && name === "seal-interleave" :
      suite === "tails" ? armJs && name === "open-interleave-tail" :
      suite === "pipeline" ? armJs && name === "open-interleave" :
      suite === "auto" ? armJs && name === "auto-both" : armJs ? name.includes("words") : name === "control";
    if (selected) {
      const defaults = join(dir, name + "-default.wasm");
      execFileSync("node_modules/.bin/asc", [...args.slice(0, -1), defaults], { stdio: "inherit", env: {
        ...target, ...(suite === "manual" ? { AS_SIMD_CHACHA20_STREAM: "0" } : {}),
        ...(suite === "auto" ? { AS_SIMD_AEAD_OPEN: "0" } : {}),
        ...(suite === "pipeline" ? { AS_SIMD_AEAD_OPEN: "interleave" } : {}),
        ...(["seal", "dispatch"].includes(suite) ? {} : { AS_SIMD_AEAD_SEAL: "0" }),
        ...(suite === "dispatch" ? {} : { AS_SIMD_AEAD_DISPATCH: "inner" }),
        ...(suite === "dispatch" && engine === "wago" ? {
          AS_SIMD_POLY1305_WORDS: "1", AS_SIMD_CHACHA20_STREAM: "1",
        } : {}),
      } });
      assert.deepEqual(readFileSync(defaults), readFileSync(wasm));
    }
  }
  const compare = suite === "auto" ? ["auto-stream", "auto-both"] : ["control", "words"];
  const pairs = sharedSource || suite === "pipeline"
    ? names.slice(1).map((name, i) => [names[i], name])
    : [compare];
  for (const pair of pairs) assert.notDeepEqual(...pair.map(name => readFileSync(join(dir, name + ".wasm"))));
  execFileSync("node", [join(fixture, "run.mjs"), dir, "check", "", suite], { stdio: "inherit" });
}
execFileSync("node", [join(fixture, "check-source.mjs"), join(root, "v8", sharedSource ? "source" : names[0], "upstream")], { stdio: "inherit" });
