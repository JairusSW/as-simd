import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [corpus, dir, ...controlFunctions] = process.argv.slice(2);
const bodies = profile => {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const functions = wat.matchAll(/^ \(func \$corpora\/([\w-]+)\/index\/(\w+)[^\n]*\n([\s\S]*?)^ \)$/gm);
  return new Map(Array.from(functions).filter(([, path]) => path === corpus).map(([, , name, body]) => [name, body]));
};
const control = bodies("control");
const auto = bodies("auto");
const selected = bodies("default");
assert.ok(control.size > 0);
assert.equal(auto.size, control.size);
assert.equal(selected.size, control.size);
for (const name of controlFunctions) assert.ok(control.has(name), name);
for (const [name, body] of selected) {
  const expected = controlFunctions.includes(name) ? control : auto;
  assert.equal(body, expected.get(name), `${dir} ${name}`);
}
