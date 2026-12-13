import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, engine] = process.argv.slice(2);
const wat = profile => readFileSync(join(dir, profile + ".wat"), "utf8");
const shipping = wat("shipping");
const profiles = { auto: wat("auto"), store: wat("store") };
for (const [kernel, profile] of [
  ["mix8", "auto"],
  ["difference8", "auto"],
  ["mix16", "store"],
  ["difference16", engine === "wago" ? "auto" : "store"],
]) {
  const pattern = new RegExp(`^ \\(func [^\\n]+/plain/${kernel} \\(param[^\\n]*[\\s\\S]+?^ \\)`, "m");
  const expected = profiles[profile].match(pattern)?.[0];
  assert.ok(expected, profile + " " + kernel);
  assert.equal(shipping.match(pattern)?.[0], expected, "default " + kernel);
}
console.log("Default signed saturation matches the timed schedules.");
