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

function functionBodies(path) {
  const module = b.readBinary(readFileSync(path));
  try {
    return ["utf16_length_from_utf8", "utf8_length_from_utf16"].map(name => {
      const target = b.getExportInfo(module.getExport(name)).value;
      const { params, results, vars, body } = b.getFunctionInfo(module.getFunction(target));
      return { params, results, vars, body: b.emitText(body) };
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
build(path, out + "/plain", clean, []);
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
  writeFileSync(changed, source.replace("if (len <= 0)", "if (len <= 1)"));
  const transform = ["--transform", resolve("transform")];
  const trailing = "    // Trailing 8–31 units.";
  assert.equal(source.split(trailing).length, 2);
  writeFileSync(out + "/hand-resume.ts", (source + "\n" + hand).replace(trailing, `
    if (len - i >= 256 &&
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
      const expected = arch === "arm64" || engine === "v8" ? "auto" : "installed-control";
      assert.ok(readFileSync(base + "/default.wasm").equals(readFileSync(base + "/" + expected + ".wasm")),
        arch + " " + engine + " must select the qualified module");
      build("api.ts", base + "/api", profile, transform, true, out);
      apiBuilds.push(base + "/api.wasm");
    }
  }
  if (apiBuilds.length)
    execFileSync(process.execPath, ["corpora/utf-length/groups/check-api.mjs", ...apiBuilds], { stdio: "inherit" });
}
