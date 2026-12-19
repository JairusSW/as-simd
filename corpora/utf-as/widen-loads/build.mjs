import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const utf = resolve(process.env.UTF_AS_DIR || "../utf-as");
const dir = resolve("build/utf-widen-loads");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
mkdirSync(dir + "/node_modules", { recursive: true });
for (const [name, path] of [["utf-as", utf], ["as-simd", root]]) {
  try {
    symlinkSync(path, dir + "/node_modules/" + name, "dir");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

writeFileSync(dir + "/installed.ts", readFileSync("corpora/utf-as/installed.ts", "utf8"));
const source = readFileSync(utf + "/assembly/utf/utf8.ts", "utf8")
  .replace(/from "\.\//g, 'from "utf-as/assembly/utf/');
const high = "const hi = i16x8.extend_high_i8x16_u(input);";
const low = "const lo = i16x8.extend_low_i8x16_u(input);";
const shuffle = base => Array.from({ length: 8 }, (_, i) => [i + base, 16]).flat().join(", ");
assert.ok(source.includes(high) && source.includes(low));
const zero = "const zero = i32x4.splat(0);";
const zipHigh = source.replace(high, zero + "\n  const hi = i8x16.shuffle(input, zero, " + shuffle(8) + ");");
const zipBoth = zipHigh.replace(low + "\n  " + zero,
  zero + "\n  const lo = i8x16.shuffle(input, zero, " + shuffle(0) + ");");

const prefix = readFileSync("corpora/utf-as/widen-loads/prefix.ts", "utf8");
const insertion = "  // 16-byte margin lets the per-12-byte inner kernel v128.load past `pos`.";
assert.ok(source.includes(insertion));
const codePoints = readFileSync("corpora/utf-as/widen-loads/code-points.ts", "utf8");
const fourByte = readFileSync("corpora/utf-as/widen-loads/four-byte.ts", "utf8");
const step = "    while (pos < maxStart) {";
assert.ok(source.includes(step));
const group = source.replace(step, `${step}
      if (maxStart - pos > 36 && (endOfCpMask & 0xffffffffffff) == 0x888888888888 &&
          decodeFourByteGroup(src + <usize>pos, out)) {
        out += 48;
        pos += 48;
        endOfCpMask >>= 48;
        continue;
      }`) + "\n" + codePoints + fourByte;
for (const [name, candidate] of [
  ["four-byte", group], ["zip-high", zipHigh], ["zip-both", zipBoth],
  ["load", source.replace(insertion, "  pos = expandPrefix(src, len, dst);\n  out += <usize>pos << 1;\n" + insertion)
    + "\n" + prefix.replace("REDUCE_BITS", "false")],
  ["load-test", source.replace(insertion, "  pos = expandPrefix(src, len, dst);\n  out += <usize>pos << 1;\n" + insertion)
    + "\n" + prefix.replace("REDUCE_BITS", "true")],
]) {
  writeFileSync(dir + "/" + name + ".ts", candidate);
  writeFileSync(dir + "/" + name + "-entry.ts",
    'export { utf16le_to_utf8, utf8_to_utf16le } from "./' + name + '";\n');
}
writeFileSync(dir + "/four-dispatch-entry.ts", readFileSync("corpora/utf-as/widen-loads/four-dispatch.ts", "utf8"));
writeFileSync(dir + "/four-prefix-entry.ts", readFileSync("corpora/utf-as/widen-loads/four-prefix.ts", "utf8") + "\n" + codePoints);
function compile(entry, output, arch, engine, widen = "0", supplementary = "0", optimize = "1") {
  execFileSync(root + "/node_modules/.bin/asc", [
    entry, "--config", "none", "--enable", "simd", "--exportRuntime", "-O3",
    ...(arch ? ["--transform", "as-simd"] : []), "-o", output,
  ], { cwd: dir, stdio: "inherit", env: {
    ...env, AS_SIMD_TARGET: arch || "", AS_SIMD_ENGINE: engine || "", AS_SIMD_SHUFFLE_WIDEN: widen,
    AS_SIMD_OPTIMIZE: optimize, AS_SIMD_UTF_CONTINUATION: "0",
    ...(supplementary === "default" ? {} : { AS_SIMD_UTF_SUPPLEMENTARY: supplementary }),
  } });
}
compile("installed.ts", "plain.wasm");
compile("installed.ts", "optimizer-off.wasm", "arm64", "v8", "0", "default", "0");
assert.deepEqual(readFileSync(dir + "/optimizer-off.wasm"), readFileSync(dir + "/plain.wasm"));
for (const arch of ["x64", "arm64"]) {
  for (const engine of arch === "x64" ? ["v8", "jsc", "wago"] : ["v8", "jsc"]) {
    const hint = arch + "-" + engine;
    mkdirSync(dir + "/" + hint, { recursive: true });
    compile("installed.ts", hint + "/control.wasm", arch, engine);
    compile("installed.ts", hint + "/auto-prefix.wasm", arch, engine, "0", "1");
    compile("installed.ts", hint + "/reentry.wasm", arch, engine, "0", "reentry");
    compile("installed.ts", hint + "/adaptive.wasm", arch, engine, "0", "adaptive");
    compile("installed.ts", hint + "/fused.wasm", arch, engine, "0", "fused");
    if (arch === "arm64") compile("installed.ts", hint + "/hybrid-dot.wasm", arch, engine, "0", "hybrid-dot");
    compile("installed.ts", hint + "/default-prefix.wasm", arch, engine, "0", "default");
    assert.deepEqual(readFileSync(dir + "/" + hint + "/default-prefix.wasm"),
      readFileSync(dir + "/" + hint + (arch === "arm64" ? "/hybrid-dot.wasm" : "/control.wasm")));
    for (const name of ["zip-high", "zip-both", "load", "load-test", "four-byte", "four-dispatch", "four-prefix"])
      compile(name + "-entry.ts", hint + "/" + name + ".wasm", arch, engine);
    compile("zip-both-entry.ts", hint + "/zip-auto.wasm", arch, engine, "1");
  }
}
execFileSync(process.execPath, [root + "/corpora/utf-as/threshold/check.mjs", "--parity-only",
  "x64-v8/control.wasm", ...["zip-high", "zip-both", "load", "load-test", "four-byte", "four-dispatch", "four-prefix", "auto-prefix", "reentry", "adaptive", "fused"].map(name => "x64-v8/" + name + ".wasm")],
{ cwd: dir, stdio: "inherit" });
execFileSync(process.execPath, [root + "/corpora/utf-as/widen-loads/check-four.mjs",
  "x64-v8/control.wasm", "x64-v8/four-byte.wasm", "x64-v8/four-dispatch.wasm", "x64-v8/four-prefix.wasm", "x64-v8/auto-prefix.wasm",
  "x64-v8/reentry.wasm", "x64-v8/adaptive.wasm", "x64-v8/fused.wasm"],
{ cwd: dir, stdio: "inherit" });
for (const hint of ["x64-v8", "x64-jsc", "x64-wago", "arm64-v8", "arm64-jsc"]) {
  const wat = execFileSync(root + "/node_modules/.bin/wasm-dis", [hint + "/zip-auto.wasm", "-o", "-"],
    { cwd: dir, encoding: "utf8" });
  assert.match(wat, /i16x8\.extend_high_i8x16_u/);
  assert.doesNotMatch(wat, /i8x16\.shuffle (0 16 1 16|8 16 9 16)/);
  const prefix = execFileSync(root + "/node_modules/.bin/wasm-dis", [hint + "/auto-prefix.wasm", "-o", "-"],
    { cwd: dir, encoding: "utf8" });
  assert.match(prefix, /v128\.store32_lane offset=56 2/);
}
execFileSync(process.execPath, [root + "/corpora/utf-as/widen-loads/check-widen.mjs"],
  { cwd: dir, stdio: "inherit" });

writeFileSync(dir + "/tables-check.ts", readFileSync(dir + "/installed.ts", "utf8") +
  'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n');
compile("tables-check.ts", "tables-control.wasm", "x64", "v8");
compile("tables-check.ts", "tables-auto.wasm", "x64", "v8", "0", "1");
compile("tables-check.ts", "tables-fused.wasm", "x64", "v8", "0", "fused");
compile("tables-check.ts", "tables-hybrid-dot.wasm", "arm64", "jsc", "0", "hybrid-dot");
execFileSync(process.execPath, [root + "/corpora/utf-as/widen-loads/check-prefix-tables.mjs",
  "tables-control.wasm", "tables-auto.wasm", "tables-fused.wasm", "tables-hybrid-dot.wasm"],
{ cwd: dir, stdio: "inherit" });
execFileSync(process.execPath, [root + "/corpora/utf-as/widen-loads/check-prefix-shape.mjs", utf],
  { cwd: dir, stdio: "inherit" });
execFileSync(process.execPath, [root + "/corpora/utf-as/widen-loads/check-relocated-runtime.mjs", utf],
  { cwd: root, stdio: "inherit" });
