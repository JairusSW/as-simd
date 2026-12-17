import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [out] = process.argv.slice(2);
assert.ok(out);
const enabled = new Set(["bitmapIntersection", "selectBytes", "minBytes", "multiplyWords"]);
function functions(engine, profile) {
  const wat = readFileSync(`${out}/${engine}/${profile}.wat`, "utf8");
  const bodies = new Map();
  for (const match of wat.matchAll(/^ \(func \$corpora\/uniform-mask-streams\/index\/(\S+)[^\n]*\n[\s\S]*?^ \)$/gm))
    bodies.set(match[1], match[0]);
  return bodies;
}

for (const engine of ["v8", "jsc", "wago"]) {
  const earlier = functions(engine, "control");
  const outlined = functions(engine, "outline");
  const chosen = functions(engine, "default");
  assert.equal(earlier.size, 7);
  assert.equal(chosen.size, engine === "wago" ? 7 : 11);
  for (const [name, before] of earlier) {
    const body = chosen.get(name);
    if (!enabled.has(name) || engine === "wago") {
      assert.equal(body, before, `${engine}/${name}`);
      continue;
    }
    const helper = [...outlined.keys()].find(key => key.startsWith(name + "."));
    assert.ok(helper);
    assert.equal(chosen.get(helper), outlined.get(helper), `${engine}/${helper}`);
    const limit = "i32.const 65536\n  i32.ge_u";
    assert.ok(body?.includes(limit));
    assert.equal(body.replace(limit, "i32.const 1024\n  i32.ge_u"), outlined.get(name), `${engine}/${name}`);
  }
}
console.log("AMD64 default mask helpers match the measured outline with the 1 MiB dispatch cutoff.");
