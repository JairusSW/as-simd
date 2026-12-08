import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const utf = resolve(process.env.UTF_AS_DIR || "../utf-as");
const stage = resolve("build/utf-surrogate-mask");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
mkdirSync(stage + "/node_modules", { recursive: true });
for (const [name, path] of [["utf-as", utf], ["as-simd", root]]) {
  try {
    symlinkSync(path, stage + "/node_modules/" + name, "dir");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}
writeFileSync(stage + "/installed.ts", readFileSync("corpora/utf-as/installed.ts", "utf8"));
const source = readFileSync(utf + "/assembly/utf/utf8.ts", "utf8")
  .replace(/from "\.\//g, 'from "utf-as/assembly/utf/');
const scalar = /const surMask =\s*<i32>\(basic0 > 0x3c00000\)[\s\S]*?\(basic2 > 0x3c00000\) << 2\);/;
assert.equal([...source.matchAll(new RegExp(scalar, "g"))].length, 1);
const hand = source.replace(scalar, "const surMask = i32x4.bitmask(i32x4.gt_u(composed, i32x4.splat(0x3c00000))) & 7;");
const surge = /    const composedMinus = [\s\S]*?    const surrogates = [^\n]*\n\n/;
assert.equal([...hand.matchAll(new RegExp(surge, "g"))].length, 1);
const lazy = hand.replace(surge, "").replace("    const surr0 =", hand.match(surge)[0] + "    const surr0 =");
const pack = source.replace(surge, `    const composedMinus = i32x4.sub(composed, SPLAT_10000);
    const highBits = v128.and(v128.shr<u32>(composedMinus, 10), SPLAT_3FF);
    const lowBits = v128.and(v128.shl<u32>(composedMinus, 16), i32x4.splat(0x03ff0000));
    const surrogates = v128.or(v128.or(highBits, lowBits), i32x4.splat(0xdc00d800));

`);
writeFileSync(stage + "/hand.ts", hand);
writeFileSync(stage + "/lazy.ts", lazy);
writeFileSync(stage + "/pack.ts", pack);
for (const name of ["hand", "lazy", "pack"]) {
  writeFileSync(stage + "/" + name + "-entry.ts",
    'export { utf16le_to_utf8, utf8_to_utf16le } from "./' + name + '";\n');
}

function compile(entry, output, hint, flags) {
  execFileSync(root + "/node_modules/.bin/asc", [
    entry, "--config", "none", "--enable", "simd", "--exportRuntime", "-O3",
    ...(hint ? ["--transform", "as-simd"] : []), "-o", output,
  ], {
    cwd: stage, stdio: "inherit",
    env: { ...env, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: hint ?? "", ...flags },
  });
}
compile("installed.ts", "plain.wasm");
for (const hint of ["v8", "jsc", "wago"]) {
  mkdirSync(stage + "/" + hint, { recursive: true });
  compile("installed.ts", hint + "/control.wasm", hint);
  compile("hand-entry.ts", hint + "/hand.wasm", hint);
  compile("installed.ts", hint + "/auto.wasm", hint, { AS_SIMD_EXTRACT_MASK: "1" });
  compile("lazy-entry.ts", hint + "/lazy.wasm", hint);
  compile("pack-entry.ts", hint + "/pack.wasm", hint);
  compile("installed.ts", hint + "/auto-pack.wasm", hint, { AS_SIMD_PACKED_TAGS: "1" });
}
function wat(name) {
  return execFileSync(root + "/node_modules/.bin/wasm-dis", [name, "-o", "-"], {
    cwd: stage, encoding: "utf8",
  });
}
assert.match(wat("v8/auto.wasm"), /i32x4\.gt_u\s+\(local\.get [^)]+\)\s+\(v128\.const i32x4 0x03c00000/);
assert.match(wat("v8/auto-pack.wasm"), /v128\.const i32x4 0xdc00d800/);
writeFileSync(stage + "/rules.ts", readFileSync("corpora/utf-as/surrogate-mask/rules.ts", "utf8"));
compile("rules.ts", "rules-plain.wasm");
compile("rules.ts", "rules-auto.wasm", "v8", { AS_SIMD_PACKED_TAGS: "1", AS_SIMD_EXTRACT_MASK: "1" });
for (const [script, args] of [
  ["surrogate-mask/check-rules.mjs", ["rules-plain.wasm", "rules-auto.wasm"]],
  ["threshold/check.mjs", ["--parity-only", "v8/control.wasm", "v8/hand.wasm", "v8/lazy.wasm",
    "v8/auto.wasm", "v8/pack.wasm", "v8/auto-pack.wasm"]],
]) {
  execFileSync(process.execPath, [root + "/corpora/utf-as/" + script, ...args], { cwd: stage, stdio: "inherit" });
}
