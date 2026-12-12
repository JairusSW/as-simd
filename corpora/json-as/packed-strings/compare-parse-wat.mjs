import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [control, candidate] = process.argv.slice(2);
assert.ok(control && candidate, "Pass the control and candidate WAT files.");

const symbol = String.raw`\$(?:"[^"]+"|[^()\s]+)`;
const functionName = new RegExp(`^ \\(func (${symbol})`);
const parseExport = new RegExp(`^ \\(export "parse" \\(func (${symbol})\\)\\)`, "m");
const directCall = new RegExp(`\\bcall (${symbol})`, "g");

function readModule(path) {
  const text = readFileSync(path, "utf8");
  const root = text.match(parseExport)?.[1];
  assert.ok(root, `Missing parse export in ${path}`);
  const bodies = new Map();
  for (const block of text.split(/(?=^ \([^\s])/m)) {
    const name = block.match(functionName)?.[1];
    if (name) bodies.set(name, block);
  }
  return { root, bodies };
}

function reachable({ root, bodies }) {
  const visited = new Set();
  const queue = [root];
  while (queue.length) {
    const name = queue.pop();
    const body = bodies.get(name);
    if (!body || visited.has(name)) continue;
    visited.add(name);
    for (const [, callee] of body.matchAll(directCall)) queue.push(callee);
  }
  return visited;
}

function canonicalLabels(body) {
  const labels = new Map();
  return body.replace(/\$(?:"__inlined_func\$[^"]+"|__inlined_func\$[^()\s]+)/g, label => {
    if (!labels.has(label)) labels.set(label, `$inlineLabel${labels.size}`);
    return labels.get(label);
  });
}

const before = readModule(control);
const after = readModule(candidate);
const reachableBefore = reachable(before);
const reachableAfter = reachable(after);
const names = new Set([...reachableBefore, ...reachableAfter]);
const changed = [];
for (const name of names) {
  const a = before.bodies.get(name);
  const b = after.bodies.get(name);
  if (!a || !b || canonicalLabels(a) !== canonicalLabels(b)) changed.push(name);
}
console.log(JSON.stringify({
  directReachableBefore: reachableBefore.size, directReachableAfter: reachableAfter.size, changed: changed.sort(),
}, null, 2));
