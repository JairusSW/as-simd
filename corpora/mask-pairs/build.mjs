import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const source = readFileSync("corpora/applications/text.ts", "utf8");
const out = "build/corpora";
mkdirSync(out, { recursive: true });
// Keep the ten predicates identical to the original cohort in both schedules.
const loop =
  /while \(blocks--\) \{\n    const x = v128.load\(p\);\n    count \+= popcnt\(([^\n]*)\);\n    p \+= 16;\n  \}/g;
assert.equal([...source.matchAll(loop)].length, 10);
for (const schedule of ["paired", "separate"]) {
  const file = out + "/mask-" + schedule;
  const code = source.replace(loop, (tail, predicate) => {
    const classify = (v) => predicate.replace(/\bx\b/g, v);
    const count =
      schedule === "paired"
        ? "popcnt(lo | (hi << 16))"
        : "popcnt(lo) + popcnt(hi)";
    return `while (blocks >= 2) {
    const a = v128.load(p);
    const b = v128.load(p + 16);
    const lo = ${classify("a")};
    const hi = ${classify("b")};
    count += ${count};
    p += 32;
    blocks -= 2;
  }
  ${tail}`;
  });
  writeFileSync(file + ".ts", code);
  execFileSync(
    "node_modules/.bin/asc",
    [
      file + ".ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      "--transform",
      "./transform",
      "-o",
      file + ".wasm",
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_TARGET: "x64",
        AS_SIMD_COMPLEMENT_MASKS: "0",
        AS_SIMD_ROW_THRESHOLDS: "0",
      },
    },
  );
}
