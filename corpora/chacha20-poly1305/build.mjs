import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profiles } from "./profiles.mjs";
import { fourBlockStream } from "./stream4.mjs";

const [arch, checkout = "../as-chacha20poly1305", suite = "manual"] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(["manual", "auto", "pipeline", "tails", "seal", "dispatch", "groups", "auth",
  "groups-tuned", "auth-tuned", "groups-x64", "groups-x64-tuned"].includes(suite));
const fixture = "corpora/chacha20-poly1305";
const root = `build/chacha20-poly1305/${suite === "manual" ? "" : suite + "-"}${arch}`;
const revision = "75a7a23255ee3f752988ba1a508672c154163b70";
const archive = execFileSync("git", ["-C", checkout, "archive", revision, "assembly", "common"]);
const entry = readFileSync(join(fixture, "entry.ts"));
const core = readFileSync(join(fixture, "core.ts"), "utf8");
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const names = profiles(suite);
const authOnly = suite.startsWith("auth");
const groupSuite = suite.startsWith("groups");
const x64Groups = suite.startsWith("groups-x64");
if (x64Groups) assert.equal(arch, "x64");
const tuned = suite.endsWith("-tuned");
const sharedSource = authOnly || (groupSuite && !x64Groups) || ["tails", "seal", "dispatch"].includes(suite);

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
    const simd = !authOnly && !["stock", "scalar-words"].includes(name);
    let groups = groupSuite && name.startsWith("groups-") ? name.slice("groups-".length) : undefined;
    if (groups === "selected") groups = !x64Groups ? "legacy" : engine === "jsc" ? "row2" : "split";
    const rowTail = groups === "row2" || x64Groups && name === "groups-selected";
    const serial = x64Groups && name === "aead-serial";
    const dispatch = groups ? "copy" : name.startsWith("aead-") ? name.slice(5) : "";
    const open = serial ? "serial-tail" :
      suite === "seal" || dispatch ? "interleave-tail" : name.startsWith("open-") ? name.slice(5) : undefined;
    const seal = serial ? "serial" : dispatch ? "interleave" : name.startsWith("seal-") ? name.slice(5) : "0";
    if (simd && !name.startsWith("auto-") && !open) {
      const file = join(upstream, "assembly/chacha20.ts");
      const original = readFileSync(file, "utf8");
      const start = original.indexOf("function core(");
      const end = original.indexOf("function incrementCounter(", start);
      assert.ok(start >= 0 && end > start);
      const single = original.slice(0, start) + core + "\n" + original.slice(end);
      writeFileSync(file, name.endsWith("4") ? fourBlockStream(single) : single);
    }

    const transform = !!open || ["control", "words", "scalar-words", "scalar-pair", "scalar-selected",
      "words4", "auto-stream", "auto-both"].includes(name);
    const args = [
      source, "--config", "none", "--enable", "bulk-memory", ...(simd ? ["--enable", "simd"] : []),
      ...(transform ? ["--transform", "./transform"] : []), "-O3",
      ...(x64Groups && name === "groups-row2" ? ["-t", join(dir, name + ".wat")] : []),
      "-o", wasm,
    ];
    const target = { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    const explicitPoly = name.endsWith("-selected") && !x64Groups ? (engine === "v8" ? "pair" : "pair-large") :
      name === "scalar-pair" ? "pair" :
        open || name.includes("words") || name === "auto-both" ? "1" : "0";
    const armJs = arch === "arm64" && engine !== "wago";
    execFileSync("node_modules/.bin/asc", args, { stdio: "inherit", env: {
      ...target, AS_SIMD_POLY1305_WORDS: explicitPoly,
      AS_SIMD_CHACHA20_STREAM: rowTail ? "row-tail" : open || name.startsWith("auto-") ? "1" : "0",
      AS_SIMD_AEAD_OPEN: open ?? "0", AS_SIMD_AEAD_SEAL: seal,
      AS_SIMD_AEAD_DISPATCH: serial ? "copy" : dispatch || "inner",
      AS_SIMD_AEAD_GROUPS: groups ?? "legacy",
    } });
    if (x64Groups && name === "groups-row2") {
      const wat = readFileSync(join(dir, name + ".wat"), "utf8");
      for (const symbol of ["ChaChaPolyOpen", "ChaChaPolySeal"])
        assert.ok(wat.includes("__asSimd" + symbol), `${engine}: missing ${symbol} SIMD lowering`);
      const start = wat.indexOf("/doStreamXORUpdate (");
      const stream = wat.slice(start, wat.indexOf("\n (func ", start));
      assert.match(stream, /i32\.const 128\s+i32\.ge_u[\s\S]*i32\.const -3\s+i32\.le_u/);
    }
    if (authOnly) execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", wasm]);
    const selected = x64Groups ? name === "groups-selected" : tuned ? armJs && name.endsWith("-selected") :
      authOnly ? armJs && name === "scalar-words" :
      suite === "groups" ? arch === "arm64" && groups === "legacy" :
      suite === "dispatch" ? arch === "arm64" && name === "aead-copy" :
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
        ...(groupSuite || suite === "seal" || suite === "dispatch" ? {} : { AS_SIMD_AEAD_SEAL: "0" }),
        ...(groupSuite || suite === "dispatch" ? {} : { AS_SIMD_AEAD_DISPATCH: "inner" }),
        ...(!tuned && armJs ? { AS_SIMD_POLY1305_WORDS: "1" } : {}),
        ...(!x64Groups && (groupSuite || suite === "dispatch") && engine === "wago" ? {
          AS_SIMD_POLY1305_WORDS: "1", AS_SIMD_CHACHA20_STREAM: "1",
        } : {}),
      } });
      assert.deepEqual(readFileSync(defaults), readFileSync(wasm));
    }
  }
  const compare = x64Groups ? ["simd4", tuned ? "groups-selected" : "auto-both"] :
    suite === "auto" ? ["auto-stream", "auto-both"] : ["control", "words"];
  const pairs = sharedSource || suite === "pipeline" || x64Groups && !tuned
    ? names.slice(1).map((name, i) => [names[i], name])
    : [compare];
  for (const pair of pairs) assert.notDeepEqual(...pair.map(name => readFileSync(join(dir, name + ".wasm"))));
  execFileSync("node", [join(fixture, "run.mjs"), dir, "check", "", suite], { stdio: "inherit" });
}
execFileSync("node", [join(fixture, "check-source.mjs"), join(root, "v8", sharedSource ? "source" : names[0], "upstream")], { stdio: "inherit" });
