import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const root = process.env.UTF_WASM_DIR ?? "build/utf-bmp-probe-isolated";
const candidate = process.argv[2] ?? "bmp-store-pair-public-tail-isolated-wago";
const modules = ["bmp-store-control-wago", candidate].map(name =>
  b.readBinary(readFileSync(`${root}/${name}.wasm`)));

function shape(m, name) {
  const info = b.getFunctionInfo(m.getFunction(name));
  const text = b.emitText(info.body);
  const calls = [...text.matchAll(/\((?:return_)?call \$([^\s)]+)/g)].map(match => match[1]);
  return {
    text: text.replace(/\(((?:return_)?call) \$[^\s)]+/g, "($1 $callee"),
    calls,
  };
}

const exported = modules.map(m => b.getExportInfo(m.getExport("encodeMode")).value);
const entry = modules.map((m, i) => shape(m, exported[i]));
assert.equal(entry[0].text, entry[1].text);
assert.equal(entry[0].calls.length, 1);
assert.equal(entry[1].calls.length, 1);
const encoder = modules.map((m, i) => shape(m, entry[i].calls[0]));
assert.equal(encoder[0].text, encoder[1].text);
assert.equal(encoder[0].calls.length, encoder[1].calls.length);
assert.ok(encoder[0].calls.length > 1);

// The final call handles scalar fallback. Every other direct edge out of
// the public encoder and the function bodies reachable from it must match.
const visited = new Set();
function check(nameA, nameB) {
  const key = JSON.stringify([nameA, nameB]);
  if (visited.has(key)) return;
  visited.add(key);
  const a = shape(modules[0], nameA), b = shape(modules[1], nameB);
  assert.equal(a.text, b.text, `ordinary encoder callee ${key}`);
  assert.equal(a.calls.length, b.calls.length);
  for (let i = 0; i < a.calls.length; i++) check(a.calls[i], b.calls[i]);
}
for (let i = 0; i < encoder[0].calls.length - 1; i++)
  check(encoder[0].calls[i], encoder[1].calls[i]);
console.log(`Wago public encoder and ${visited.size} ordinary callees match modulo function indices.`);
for (const module of modules) module.dispose();
