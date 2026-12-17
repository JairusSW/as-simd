import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [out, experiment] = process.argv.slice(2);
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
  if (experiment === "fill-split") {
    const split = functions(engine, "split");
    const fills = functions(engine, "fill-split");
    assert.equal(fills.get("selectBytes"), earlier.get("selectBytes"), engine);
    for (const name of earlier.keys()) {
      if (name === "selectBytes") continue;
      const dense = name + ".as-simd-mask-dense";
      assert.ok(split.has(dense), `${engine}/${dense}`);
      assert.equal(fills.get(dense), split.get(dense), `${engine}/${dense}`);
    }
    continue;
  }
  const outlined = functions(engine, "outline");
  const absorbing = functions(engine, "absorbing");
  const chosen = functions(engine, "default");
  assert.equal(earlier.size, 7);
  assert.equal(chosen.size, engine === "wago" ? 7 : 13);
  for (const [name, before] of earlier) {
    const body = chosen.get(name);
    if (!enabled.has(name) || engine === "wago") {
      assert.equal(body, before, `${engine}/${name}`);
      continue;
    }
    const measured = name === "selectBytes" ? outlined : absorbing;
    const helpers = [...measured.keys()].filter(key => key.startsWith(name + "."));
    // The multiplication helper already handles only zero, so
    // Binaryen shares it between the two operand orders.
    assert.equal(helpers.length, name === "selectBytes" || name === "multiplyWords" ? 1 : 2);
    for (const helper of helpers) {
      const expected = measured.get(helper);
      assert.equal(chosen.get(helper), expected, `${engine}/${helper}`);
      if (helper.endsWith("-absorb")) {
        assert.match(expected, /memory\.fill/);
        assert.doesNotMatch(expected, /memory\.copy/);
      }
    }
    const limit = "i32.const 65536\n  i32.ge_u";
    assert.ok(body?.includes(limit));
    assert.equal(body.replace(limit, "i32.const 1024\n  i32.ge_u"), measured.get(name), `${engine}/${name}`);
  }
}
if (experiment === "fill-split")
  console.log("Fill dispatch reuses the measured dense functions and preserves byte selection.");
else
  console.log("AMD64 default mask helpers match the measured schedules with the 1 MiB dispatch cutoff.");
