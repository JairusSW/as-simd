import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const bodies = profile => {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  return new Map(Array.from(wat.matchAll(/^ \(func \$corpora\/float-range\/index\/(\w+)[^\n]*\n([\s\S]*?)^ \)$/gm),
    ([, name, body]) => [name, body]));
};
const control = bodies("control");
const auto = bodies("auto");
const selected = bodies("default");
assert.equal(selected.size, 4);
for (const [name, body] of selected) {
  const expected = name === "blockGain" ? auto : control;
  assert.equal(body, expected.get(name), `${dir} ${name}`);
}
