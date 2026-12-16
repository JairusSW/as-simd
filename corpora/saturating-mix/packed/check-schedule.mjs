import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, engine, ...profilesToCheck] = process.argv.slice(2);
const wat = profile => readFileSync(join(dir, profile + ".wat"), "utf8");
const indexedBodies = profile => new Map(wat(profile).split(/^ \(func /m).slice(1)
  .filter(text => text.startsWith("$corpora/saturating-mix/packed/indexed/"))
  .map(text => [text.split(" ", 1)[0].split("/").at(-1), text]));

if (engine === "native-indexed") {
  const control = indexedBodies("control");
  const cursor = indexedBodies("cursor");
  const selected = indexedBodies("default");
  for (const kernel of ["mix16", "difference16", "mix8", "difference8"]) {
    const expected = (kernel === "mix16" ? control : cursor).get(kernel);
    assert.ok(expected, kernel);
    assert.equal(selected.get(kernel), expected, kernel);
  }
  console.log("ARM64 Wago defaults match the measured native saturation schedules.");
  process.exit(0);
}
if (engine === "indexed") {
  const control = indexedBodies("control");
  for (const profile of profilesToCheck.length ? profilesToCheck : ["adaptive"]) {
    const tuned = indexedBodies(profile);
    for (const kernel of ["mix16", "difference16", "mix8", "difference8"]) {
      assert.ok(control.has(kernel) && tuned.has(kernel), kernel);
      assert.notEqual(tuned.get(kernel), control.get(kernel), kernel);
      assert.doesNotMatch(tuned.get(kernel), /call \$[^\s]*\/__new\b/, kernel);
    }
  }
  console.log("All four indexed saturation kernels use the new schedule without allocating.");
  process.exit(0);
}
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
