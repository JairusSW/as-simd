import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import b from "assemblyscript/binaryen";

const [arch, stage] = process.argv.slice(2);
assert.ok(["arm64", "x64"].includes(arch));
const out = resolve("build/utf-length-groups");
mkdirSync(out, { recursive: true });
const dir = resolve(process.env.UTF_AS_DIR ?? "../utf-as");
const path = dir + "/assembly/utf/length.ts";
const source = readFileSync(path, "utf8");

function functionBodies(path, outlineParams) {
  const module = b.readBinary(readFileSync(path));
  try {
    return ["utf16_length_from_utf8", "utf8_length_from_utf16"].map(name => {
      const target = b.getExportInfo(module.getExport(name)).value;
      const { params, results, vars, body } = b.getFunctionInfo(module.getFunction(target));
      const text = b.emitText(body);
      if (outlineParams && name === "utf8_length_from_utf16") {
        const calls = [...text.matchAll(/\(call \$([^\s)]+)/g)];
        assert.equal(calls.length, 1, `${path}: expected one outlined call`);
        const target = b.getFunctionInfo(module.getFunction(calls[0][1]));
        assert.deepEqual(b.expandType(target.params), Array(outlineParams).fill(b.i32));
        assert.equal(target.results, b.i64);
        const helper = b.emitText(target.body);
        assert.ok(helper.includes("v128.load") && helper.includes("i8x16.bitmask"), `${path}: expected the packed sizing body`);
      }
      return { params, results, vars, body: text };
    });
  } finally {
    module.dispose();
  }
}

const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function build(input, output, env, args, simd = true, cwd = process.cwd()) {
  execFileSync(resolve("node_modules/.bin/asc"), [
    input, "--config", "none", ...(simd ? ["--enable", "simd"] : []), "-O3", "--exportRuntime",
    ...args, "-o", output + ".wasm",
  ], { stdio: "inherit", env, cwd });
}
if (stage === "defaults") {
  const previous = out + "/previous";
  const entry = "installed.ts";
  const previousRevision = "eaec43309d00a90a4bfa3a934060ad23e63472b5";
  const utfAs = out + "/node_modules/utf-as";
  mkdirSync(out + "/node_modules", { recursive: true });
  if (!existsSync(utfAs)) symlinkSync(dir, utfAs);
  else assert.equal(realpathSync(utfAs), realpathSync(dir));
  writeFileSync(out + "/" + entry,
    'export { utf16_length_from_utf8, utf8_length_from_utf16 } from "utf-as/assembly/utf/length";\n');
  mkdirSync(previous, { recursive: true });
  const tar = execFileSync("git", ["archive", previousRevision, "transform/lib", "transform/package.json"], {
    maxBuffer: 32 * 1024 * 1024,
  });
  execFileSync("tar", ["-xf", "-", "-C", previous], { input: tar });
  for (const engine of ["v8", "jsc", "wago"]) {
    const base = out + "/" + arch + "/" + engine;
    mkdirSync(base, { recursive: true });
    const profile = { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    build(entry, base + "/previous", profile, ["--transform", previous + "/transform"], true, out);
    build(entry, base + "/default", profile, ["--transform", resolve("transform")], true, out);
    build(entry, base + "/plain", clean, [], true, out);
    assert.deepEqual(functionBodies(base + "/default.wasm")[0], functionBodies(base + "/previous.wasm")[0]);
  }
  process.exit(0);
}
if (stage === "outlined-preset") {
  assert.equal(arch, "x64");
  for (const [engine, expected] of [["v8", "resume"], ["jsc", "outlined"], ["wago", "control"]]) {
    const base = out + "/" + arch + "/" + engine;
    build("installed.ts", base + "/default", { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine },
      ["--transform", resolve("transform")], true, out);
    assert.ok(readFileSync(base + "/default.wasm").equals(readFileSync(base + "/" + expected + ".wasm")),
      `${arch}/${engine} default should match ${expected} byte for byte`);
    console.log(`${arch}/${engine} default matches ${expected} byte for byte`);
  }
  process.exit(0);
}

build(path, out + "/plain", clean, []);
if (stage === "outlined") {
  mkdirSync(out + "/node_modules", { recursive: true });
  const utfAs = out + "/node_modules/utf-as";
  if (!existsSync(utfAs)) symlinkSync(dir, utfAs);
  else assert.equal(realpathSync(utfAs), realpathSync(dir));
  writeFileSync(out + "/installed.ts",
    'export { utf16_length_from_utf8, utf8_length_from_utf16 } from "utf-as/assembly/utf/length";\n');
  const transform = ["--transform", resolve("transform")];
  for (const engine of ["v8", "jsc", "wago"]) {
    const base = out + "/" + arch + "/" + engine;
    mkdirSync(base, { recursive: true });
    for (const mode of ["control", "resume", "outlined", "outlined-ascii"]) {
      build("installed.ts", base + "/" + mode, {
        ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF16_LENGTH: mode === "control" ? "0" : mode,
      }, transform, true, out);
    }
    const control = functionBodies(base + "/control.wasm");
    for (const mode of ["outlined", "outlined-ascii"]) {
      const entry = functionBodies(base + "/" + mode + ".wasm", mode === "outlined" ? 3 : 2);
      assert.deepEqual(entry[0], control[0], "the UTF-8 input entry should stay unchanged");
    }
  }
  process.exit(0);
}

const hand = readFileSync("corpora/utf-length/groups/hand.ts", "utf8");
const marker = "  let i: i32 = 0;\n  let total: i32 = 0;";
assert.equal(source.split(marker).length, 2);
writeFileSync(out + "/hand.ts", (source + "\n" + hand).replace(marker, marker + `
  if (ASC_FEATURE_SIMD) {
    const prefix = UTF_LENGTH_MODE < 5 ? __lengthPrefix(src, len) : __lengthSeams(src, len);
    i = <i32>(prefix >> 32);
    total = <i32>prefix;
  }
`));
for (let mode = 1; mode <= 6; mode++)
  build(out + "/hand.ts", out + "/hand" + mode, clean, ["--use", "UTF_LENGTH_MODE=" + mode]);
for (const engine of ["v8", "jsc", "wago"]) {
  const base = out + "/" + arch + "/" + engine;
  mkdirSync(base, { recursive: true });
  build(path, base + "/control", {
    ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF16_LENGTH: "0",
  }, ["--transform", "./transform"]);
}

if (stage === "auto" || stage === "preset") {
  mkdirSync(out + "/node_modules", { recursive: true });
  const utfAs = out + "/node_modules/utf-as";
  if (!existsSync(utfAs)) symlinkSync(dir, utfAs);
  else assert.equal(realpathSync(utfAs), realpathSync(dir));
  const entry = out + "/installed.ts";
  writeFileSync(entry,
    'export { utf16_length_from_utf8, utf8_length_from_utf16 } from "utf-as/assembly/utf/length";\n');
  writeFileSync(out + "/api.ts", readFileSync("corpora/utf-length/groups/api.ts"));
  const changed = out + "/different-length.ts";
  writeFileSync(changed, source.replace("if (w2 < 0xDC00 || w2 >= 0xE000)", "if (w2 < 0xDC00 || w2 > 0xE000)"));
  const transform = ["--transform", resolve("transform")];
  const trailing = "    // Trailing 8–31 units.";
  assert.equal(source.split(trailing).length, 2);
  writeFileSync(out + "/hand-resume.ts", (source + "\n" + hand).replace(trailing, `
    if (len - i >= 256 && len <= 0x7fffffdf &&
        <u64>src + (<u64><u32>len << 1) <= (<u64>memory.size() << 16)) {
      const prefix = __lengthSeams(src + (<usize>i << 1), len - i);
      i += <i32>(prefix >> 32);
      total += <i32>prefix;
    }
` + trailing));
  build(changed, out + "/different-disabled", { ...clean, AS_SIMD_UTF16_LENGTH: "0" }, transform);
  build(changed, out + "/different-enabled", { ...clean, AS_SIMD_UTF16_LENGTH: "ascii" }, transform);
  assert.deepEqual(readFileSync(out + "/different-disabled.wasm"), readFileSync(out + "/different-enabled.wasm"));
  const apiBuilds = [];
  for (const engine of ["v8", "jsc", "wago"]) {
    const base = out + "/" + arch + "/" + engine;
    const profile = { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    const mode = arch === "arm64" ? "ascii" : "resume";
    build("installed.ts", base + "/installed-control", { ...profile, AS_SIMD_UTF16_LENGTH: "0" }, transform, true, out);
    build("installed.ts", base + "/auto", { ...profile, AS_SIMD_UTF16_LENGTH: mode }, transform, true, out);
    build("installed.ts", base + "/swar", { ...profile, AS_SIMD_UTF16_LENGTH: "0" }, transform, false, out);
    build(out + (arch === "arm64" ? "/hand.ts" : "/hand-resume.ts"),
      base + "/hand-transformed", { ...profile, AS_SIMD_UTF16_LENGTH: "0" },
      [...transform, "--use", "UTF_LENGTH_MODE=" + (arch === "arm64" ? 6 : 5)]);
    const control = functionBodies(base + "/installed-control.wasm");
    const auto = functionBodies(base + "/auto.wasm");
    assert.deepEqual(control, functionBodies(base + "/control.wasm"));
    assert.deepEqual(auto[0], control[0], "only the UTF-16 input entry point should change");
    assert.notEqual(auto[1].body, control[1].body, "the package entry point should be optimized");
    assert.deepEqual(auto, functionBodies(base + "/hand-transformed.wasm"));
    if (stage === "preset") {
      build("installed.ts", base + "/default", profile, transform, true, out);
      const expected = arch === "arm64" || engine === "v8" ? "auto" : engine === "jsc" ? "outlined" : "installed-control";
      if (expected === "outlined")
        build("installed.ts", base + "/outlined", { ...profile, AS_SIMD_UTF16_LENGTH: "outlined" }, transform, true, out);
      assert.ok(readFileSync(base + "/default.wasm").equals(readFileSync(base + "/" + expected + ".wasm")),
        arch + " " + engine + " must select the qualified module");
      build("api.ts", base + "/api", profile, transform, true, out);
      apiBuilds.push(base + "/api.wasm");
    }
  }
  if (apiBuilds.length)
    execFileSync(process.execPath, ["corpora/utf-length/groups/check-api.mjs", ...apiBuilds], { stdio: "inherit" });
}
