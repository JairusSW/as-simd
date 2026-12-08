import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const path = process.argv[2];
const before = readFileSync(path, "utf8");
const ascii = "    if (block_is_ascii(b0, b1, b2, b3)) {";
const first = "    const inv0 = i8x16.sub_sat_u(b0, SPLAT_F4);";
const last =
  "    if (v128.any_true(v128.or(v128.or(inv0, inv1), v128.or(inv2, inv3)))) return -1;";
assert.equal(before.split(ascii).length, 2);
assert.equal(before.split(first).length, 2);
assert.equal(before.split(last).length, 2);
const maximum =
  "    const highest = i8x16.max_u(i8x16.max_u(b0, b1), i8x16.max_u(b2, b3));";
const after = before.replace(
  ascii,
  maximum + "\n    if (i8x16.bitmask(highest) === 0) {",
);
const start = after.indexOf(first);
const end = after.indexOf(last);
assert.ok(end > start);
writeFileSync(
  path,
  after.slice(0, start) +
    "    if (v128.any_true(i8x16.sub_sat_u(highest, SPLAT_F4))) return -1;" +
    after.slice(end + last.length),
);
