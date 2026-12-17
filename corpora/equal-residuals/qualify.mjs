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
  const normalize = body => body.replace(/(MultiWordStream|SatStream)\d+/g, "$1")
    .replace(/(\$__inlined_func\$[^\s)]+)\$\d+\b/g, "$1");
  const selected = engine === "wago" ? ["byteResidual"] : ["byteResidual", "pcmClippedResidual"];
  for (const name of control.keys()) {
    const body = chosen.get(name);
    if (!selected.includes(name)) {
      assert.equal(scanner(body), undefined, `${engine}/${name}`);
      if (engine === "jsc" && name === "xorResidual") {
        // The selected subtraction removes the remaining observable
        // scratch user, so Binaryen can privatize this XOR's scratch too.
        assert.doesNotMatch(body, /global\.(?:get|set)/);
        assert.equal((body.match(/i64\.xor/g) ?? []).length, 2);
      } else {
        assert.equal(normalize(body), normalize(control.get(name)), `${engine}/${name}`);
      }
      continue;
    }
    const selectedScan = scanner(body);
    const measuredScan = scanner(measured.get(name));
    assert.ok(selectedScan && measuredScan, `${engine}/${name}`);
    assert.equal(normalize(chosen.get(selectedScan)), normalize(measured.get(measuredScan)), `${engine}/${name}`);
    assert.equal(normalize(body), normalize(measured.get(name)), `${engine}/${name}`);
  }
}
console.log("The AMD64 defaults use the measured byte and clipped halfword paths.");
