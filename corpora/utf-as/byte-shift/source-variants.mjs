import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [file, profile] = process.argv.slice(2);
const source = readFileSync(file, "utf8");
if (profile === "hand" || profile === "signed") {
  const original = "return v128.and(v128.shr<u16>(v, 4), MASK_0x0F());";
  assert.equal(source.split(original).length, 2);
  const shortened = profile === "hand"
    ? "return i8x16.shr_u(v, 4);"
    : "return v128.and(i8x16.shr_s(v, 4), MASK_0x0F());";
  writeFileSync(file, source.replace(original, shortened));
} else {
  assert.ok(["merged", "merged-dense", "eager"].includes(profile));
  const start = source.indexOf("  // `i8x16.bitmask` extracts");
  const end = source.indexOf("\n}", start);
  assert.ok(start >= 0 && end > start);
  const dirty = ["prevInput", "b0", "b1", "b2"].map((prev, i) =>
    `error = check_chunk(b${i}, ${prev}, error);`);
  const tests = dirty.map((_, i) => `  const d${i} = i8x16.bitmask(b${i}) != 0;`);
  const clean = ["prevIncomplete", ...["b0", "b1", "b2"].map(name => `is_incomplete(${name})`)];
  const branches = dirty.flatMap((check, i) => [
    `  if (d${i}) {`,
    "    " + check,
    "  } else {",
    `    error = v128.or(error, ${clean[i]});`,
    "  }",
  ]);
  const dense = profile === "merged-dense" ? [
    "  if (d0 & d1 & d2 & d3) {",
    ...dirty.map(check => "    " + check),
    "    return error;",
    "  }",
  ] : [];
  const body = profile === "eager" ? dirty.map(check => "  " + check)
    : [...tests, ...dense, ...branches];
  writeFileSync(file, source.slice(0, start) + [...body, "  return error;"].join("\n") + source.slice(end));
}
