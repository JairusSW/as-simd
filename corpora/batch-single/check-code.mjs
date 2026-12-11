import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [control, ...candidates] = process.argv.slice(2);
const bodies = file => new Map([...readFileSync(file, "utf8")
  .matchAll(/^ \(func \$corpora\/applications\/([\w/]+) ([\s\S]*?)^ \)$/gm)]
  .map(([, name, body]) => [name, body]));
const reference = bodies(control);
assert.equal(reference.size, 24);
for (const file of candidates) {
  const actual = bodies(file);
  assert.deepEqual(new Set(actual.keys()), new Set(reference.keys()));
  for (const [name, body] of actual) {
    if (name.startsWith("buffers/")) assert.equal(body, reference.get(name), name);
    else assert.match(body, /loop \$[^ ]+-lane-count\n/, name);
  }
}
