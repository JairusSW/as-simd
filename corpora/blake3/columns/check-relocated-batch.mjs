import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import {
  scheduleBlakePairedColumns,
  scheduleBlakeScalarBatches,
  scheduleBlakeWholeBatch,
} from "../../../transform/lib/blake-columns.js";

const archive = "corpora/blake3/columns/pinned-blake-as-1b4ce1f7.tar.gz";
const names = ["hasher_simd", "compress_simd", "compress", "constants"];
const text = Object.fromEntries(
  names.map((name) => [
    name,
    execFileSync("tar", ["-xOf", archive, `assembly/blake3/${name}.ts`], {
      encoding: "utf8",
    }),
  ]),
);

function parse(hasherName, simdName = "compress_simd") {
  const parser = new Parser();
  for (const name of names) {
    const path =
      name === "hasher_simd"
        ? hasherName
        : name === "compress_simd"
          ? simdName
          : name;
    parser.parseFile(text[name], `vendor/blake3/${path}.ts`, false);
  }
  return parser;
}

let pairedBody;
for (const simdName of ["compress_simd", "renamed_simd"]) {
  const parser = parse("hasher_simd", simdName);
  assert.equal(scheduleBlakePairedColumns(parser), true);
  const body = ASTBuilder.build(parser.sources[1]);
  if (pairedBody)
    assert.equal(
      body,
      pairedBody,
      "renaming the SIMD compressor changed the pair schedule",
    );
  pairedBody = body;
}

const ordinary = new Parser();
ordinary.parseFile(
  readFileSync("transform/__tests__/public-buffer-fixture.ts", "utf8") +
    "\nfunction compress2Chunks(): void {}\n",
  "ordinary.ts",
  false,
);
const ordinaryStatements = ordinary.sources[0].statements.length;
assert.equal(scheduleBlakePairedColumns(ordinary), false);
assert.equal(scheduleBlakeScalarBatches(ordinary, "local"), false);
assert.equal(ordinary.sources[0].statements.length, ordinaryStatements);

let tuned;
for (const name of ["hasher_simd", "renamed_hasher"]) {
  const parser = parse(name);
  const before = ASTBuilder.build(parser.sources[0]);
  assert.equal(
    scheduleBlakeWholeBatch(parser, "exact"),
    true,
    `batch tuning should follow proven imports from ${name}`,
  );
  const body = ASTBuilder.build(parser.sources[0]);
  assert.notEqual(body, before);
  if (tuned)
    assert.equal(body, tuned, "renaming the owner changed the tuned body");
  tuned = body;
}

const altered = new Parser();
for (const name of names)
  altered.parseFile(
    text[name] + (name === "hasher_simd" ? "\nconst changed: i32 = 1;\n" : ""),
    `vendor/blake3/${name}.ts`,
    false,
  );
assert.equal(scheduleBlakeWholeBatch(altered, "exact"), false);

const changedDependency = new Parser();
for (const name of names)
  changedDependency.parseFile(
    name === "constants"
      ? text[name].replace("0x6A09E667", "0x6A09E668")
      : text[name],
    `vendor/blake3/${name}.ts`,
    false,
  );
const before = changedDependency.sources.map((source) =>
  ASTBuilder.build(source),
);
assert.equal(scheduleBlakeWholeBatch(changedDependency, "exact"), false);
assert.deepEqual(
  changedDependency.sources.map((source) => ASTBuilder.build(source)),
  before,
);
console.log(
  "BLAKE batch tuning follows renamed imports and SIMD sources and rejects changed dependencies.",
);
