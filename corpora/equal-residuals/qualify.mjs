import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [out] = process.argv.slice(2);
function functions(dir, profile) {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const bodies = new Map();
  for (const [body, name] of wat.matchAll(/^ \(func \$corpora\/equal-residuals\/index\/(\S+)[^\n]*\n[\s\S]*?^ \)$/gm))
    bodies.set(name, body);
  return bodies;
}

for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${out}/${engine}`;
  const chosen = functions(dir, "default");
  const measured = functions(dir, "runs");
  const control = functions(dir, "control");
  const scanner = body => /call \$corpora\/equal-residuals\/index\/(\S+Scan)\b/.exec(body)?.[1];
  const normalize = body => body.replace(/MultiWordStream\d+/g, "MultiWordStream")
    .replace(/(\$__inlined_func\$[^\s)]+)\$\d+\b/g, "$1");
  const selectedScan = scanner(chosen.get("byteResidual"));
  const measuredScan = scanner(measured.get("byteResidual"));
  assert.ok(selectedScan && measuredScan, engine);
  assert.equal(normalize(chosen.get(selectedScan)), normalize(measured.get(measuredScan)), engine);
  assert.equal(normalize(chosen.get("byteResidual")), normalize(measured.get("byteResidual")), engine);
  for (const name of ["pcmResidual", "pcmClippedResidual", "xorResidual"])
    assert.equal(normalize(chosen.get(name)), normalize(control.get(name)), `${engine}/${name}`);
}
console.log("The AMD64 byte-residual default uses the measured packed scanner and dense loop.");
