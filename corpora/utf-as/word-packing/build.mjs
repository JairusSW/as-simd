import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  readlinkSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
const profile = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")),
);
const pkg = resolve(process.env.UTF_AS_DIR || "../utf-as");
const dir = resolve("build/corpora/utf-word-packing");
mkdirSync(dir + "/node_modules", { recursive: true });
for (const [name, path] of [
  ["utf-as", pkg],
  ["as-simd", process.cwd()],
]) {
  const link = dir + "/node_modules/" + name;
  try {
    if (readlinkSync(link) === path) continue;
    unlinkSync(link);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  symlinkSync(path, link);
}
const base = readFileSync(pkg + "/assembly/utf/utf8_swar.ts", "utf8").replace(
  'from "./utf8";',
  'from "utf-as/assembly/utf/utf8";',
);
const helpers = readFileSync("corpora/utf-as/word-packing/paired.ts", "utf8");
const exports =
  'export {utf8_to_utf16le_swar as utf8_to_utf16le, utf16le_to_utf8_swar as utf16le_to_utf8} from "./kernel";';
writeFileSync(dir + "/index.ts", exports);
for (const mode of ["plain", "pair", "auto"]) {
  let source = base;
  if (mode === "pair") {
    let matches = 0;
    source = source.replace(
      /store<u64>\(out, widenLo\((w[01]?)\)(, 16)?\);\s*store<u64>\(out, widenLo\(\1 >> 32\), (?:8|24)\);/g,
      (_, w, offset) => {
        matches++;
        const n = offset ? 16 : 0;
        return (
          "{ const v = widenWord(" +
          w +
          "); store<u64>(out, i64x2.extract_lane(v, 0), " +
          n +
          "); store<u64>(out, i64x2.extract_lane(v, 1), " +
          (n + 8) +
          "); }"
        );
      },
    );
    assert.equal(matches, 4);
    const pack =
      "store<u32>(out, packLo(w0));\n      store<u32>(out, packLo(w1), 4);";
    assert.ok(source.includes(pack));
    source = source.replace(pack, "packWords(out, w0, w1);") + "\n" + helpers;
  }
  writeFileSync(dir + "/kernel.ts", source);
  execFileSync(
    resolve("node_modules/.bin/asc"),
    [
      "index.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "--exportRuntime",
      "-O3",
      "--transform",
      "as-simd",
      "-o",
      mode + ".wasm",
    ],
    {
      cwd: dir,
      stdio: "inherit",
      env: { ...profile, AS_SIMD_GP_PACKING: mode === "auto" ? "1" : "0" },
    },
  );
}
for (const [mode, path, transform, enabled] of [
  ["installed-swar", "utf-as/assembly/utf/utf8_swar", false, false],
  ["installed-0", "utf-as/assembly/utf/utf8_swar", true, false],
  ["installed-1", "utf-as/assembly/utf/utf8_swar", true, true],
  ["portable-default", "utf-as/assembly/utf/utf8_swar", true, undefined],
  ["x64-default", "utf-as/assembly/utf/utf8_swar", true, undefined],
  ["x64-enabled", "utf-as/assembly/utf/utf8_swar", true, true],
  ["native", "utf-as/assembly/utf/utf8", false, false],
  ["simd-auto", "utf-as/assembly/utf/utf8", true, true],
]) {
  writeFileSync(
    dir + "/installed.ts",
    path === "utf-as/assembly/utf/utf8"
      ? 'export {utf8_to_utf16le, utf16le_to_utf8} from "' + path + '";'
      : exports.replace("./kernel", path),
  );
  execFileSync(
    resolve("node_modules/.bin/asc"),
    [
      "installed.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "--exportRuntime",
      "-O3",
      ...(transform ? ["--transform", "as-simd"] : []),
      "-o",
      mode + ".wasm",
    ],
    {
      cwd: dir,
      stdio: "inherit",
      env: {
        ...profile,
        ...(mode.startsWith("x64-") ? { AS_SIMD_TARGET: "x64" } : {}),
        ...(enabled === undefined ? {} : { AS_SIMD_GP_PACKING: enabled ? "1" : "0" }),
      },
    },
  );
}
for (const qualified of ["installed-1", "portable-default", "x64-enabled"])
  assert.deepEqual(readFileSync(dir + "/x64-default.wasm"), readFileSync(dir + "/" + qualified + ".wasm"));
execFileSync(
  process.execPath,
  [
    "corpora/utf-as/run.mjs",
    dir + "/plain.wasm",
    dir + "/pair.wasm",
    dir + "/auto.wasm",
    dir + "/installed-0.wasm",
    dir + "/installed-1.wasm",
    dir + "/native.wasm",
    dir + "/simd-auto.wasm",
    dir + "/installed-swar.wasm",
    "--verify",
  ],
  { stdio: "inherit" },
);
execFileSync(process.execPath, ["corpora/utf-as/word-packing/check.mjs"], {
  stdio: "inherit",
});

execFileSync(process.execPath, ["corpora/utf-as/word-packing/live.mjs"], {
  stdio: "inherit",
});
