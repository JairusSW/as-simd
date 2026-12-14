import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/copy-checksum-tests";
mkdirSync(dir, { recursive: true });
const source = readFileSync("corpora/zlib/encode.ts", "utf8");
writeFileSync(dir + "/app.ts", readFileSync("corpora/zlib/app.ts"));
const mutations = [
  ["different copy source", "v128.load(input+i)", "v128.load(input+i+1)"],
  ["tail skips a byte", "++i) store<u8>", "i+=2) store<u8>"],
  ["read crosses chunk end", "input+consumed+len", "input+consumed+len+1"],
  ["skipped scan bytes", "consumed += len", "consumed += len + 1"],
  ["observable checksum store", "a += load<u8>(p);", "store<u8>(p, 7); a += load<u8>(p);"],
  ["trapping modular reduction", "u32(pair) % 65521", "u32(pair) % load<u32>(input)"],
  ["nonconstant chunk bound", "size-consumed, 5552", "size-consumed, load<u32>(input)"],
];
function compile(entry, mode, extra = [], engine, kind = "vector") {
  const bulk = kind === "bulk", indexed = kind === "indexed";
  const out = dir + "/" + entry + "-" + mode + (engine ? "-" + engine : "") + (bulk || indexed ? "-" + kind : "");
  execFileSync(
    "node_modules/.bin/asc",
    [
      dir + "/" + entry + ".ts",
      "--config",
      "none",
      bulk || indexed ? "--disable" : "--enable",
      "simd",
      ...(bulk ? ["--use", "AS_SIMD_ADLER_BULK_COPY=1"] : []),
      "-O3",
      "--use",
      "HAND=0",
      "--transform",
      "./transform",
      ...extra,
      "-o",
      out + ".wasm",
      "-t",
      out + ".wat",
    ],
    {
      env: { ...process.env, AS_SIMD_COPY_CHECKSUM: bulk || indexed ? "1" : mode,
        AS_SIMD_BULK_COPY_CHECKSUM: bulk ? mode : "0", AS_SIMD_WEIGHTED_BYTES: "1", AS_SIMD_ADLER_SCHEDULE: "0",
        AS_SIMD_INDEXED_COPY_CHECKSUM: indexed ? mode : "0",
        ...(bulk || indexed ? { AS_SIMD_TARGET: "arm64" } : {}),
        ...(engine ? { AS_SIMD_ENGINE: engine } : {}) },
    },
  );
  return readFileSync(out + ".wasm");
}
for (const [reason, before, after] of mutations) {
  assert.equal(source.split(before).length, 2, reason);
  writeFileSync(dir + "/encode.ts", source.replace(before, after));
  for (const entry of ["encode", "app"])
    assert.deepEqual(compile(entry, "1"), compile(entry, "0"), reason + " (" + entry + ")");
}
writeFileSync(dir + "/encode.ts", source);
for (const entry of ["encode", "app"]) {
  const shared = ["--enable", "threads", "--sharedMemory", "--maximumMemory", "16"];
  assert.deepEqual(compile(entry, "1", shared), compile(entry, "0", shared));
  const fused = compile(entry, "1");
  assert.notDeepEqual(fused, compile(entry, "0"));
  assert.deepEqual(compile(entry, "1", [], "wago"), fused);
  assert.match(readFileSync(dir + "/" + entry + "-1.wat", "utf8"), /v128\.store align=1/);
}
execFileSync(process.execPath, ["corpora/zlib/check-fused.mjs", "1", "0", dir], { stdio: "inherit" });
for (const replacement of ["memory.copy(dst, input + 1, size)", "memory.copy(dst, input, size - 1)"]) {
  assert.ok(source.includes("memory.copy(dst, input, size)"));
  writeFileSync(dir + "/encode.ts", source.replace("memory.copy(dst, input, size)", replacement));
  assert.deepEqual(compile("app", "1", [], "v8", "bulk"), compile("app", "0", [], "v8", "bulk"));
}
writeFileSync(dir + "/encode.ts", source);
for (const entry of ["encode", "app"]) {
  const control = compile(entry, "0", [], "v8", "bulk");
  const fused = compile(entry, "1", [], "v8", "bulk");
  assert.notDeepEqual(fused, control);
  assert.notDeepEqual(compile(entry, "paired", [], "v8", "bulk"), fused);
}
for (const mode of ["1", "paired"])
  execFileSync(process.execPath, ["corpora/zlib/check-fused.mjs", mode + "-v8-bulk", "0-v8-bulk", dir], { stdio: "inherit" });
writeFileSync(dir + "/encode.ts", source.replace("input+consumed+len", "input+consumed+len+1"));
compile("app", "1", [], "v8", "indexed");
assert.doesNotMatch(readFileSync(dir + "/app-1-v8-indexed.wat", "utf8"), /as-simd-copy|i64\.store offset=56/);
writeFileSync(dir + "/encode.ts", source + `
import { v128_swar } from "../../assembly/v128/fallback";
export function seedScratch(word: u64): void { v128_swar(0, word); }
export function scratch(): u64 { return v128_swar.take_hi(); }
`);
writeFileSync(dir + "/app.ts", readFileSync("corpora/zlib/app.ts") + '\nexport { scratch, seedScratch } from "./encode";\n');
for (const entry of ["encode", "app"]) {
  const control = compile(entry, "0", ["--exportRuntime"], "v8", "indexed");
  const fused = compile(entry, "1", ["--exportRuntime"], "v8", "indexed");
  assert.notDeepEqual(fused, control);
  assert.match(readFileSync(dir + "/" + entry + "-1-v8-indexed.wat", "utf8"), /i64\.store offset=56/);
}
execFileSync(process.execPath,
  ["corpora/zlib/check-fused.mjs", "1-v8-indexed", "0-v8-indexed", dir], { stdio: "inherit" });
console.log(
  "Copy/checksum fusion preserved separate loops for alias-sensitive, effectful and incomplete scans.",
);
