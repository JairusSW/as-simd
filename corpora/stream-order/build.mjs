import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/corpora/stream-order";
const source = readFileSync("corpora/applications/buffers.ts", "utf8");
const template = readFileSync("corpora/stream-order/schedule.ts", "utf8");
const entries = [];
for (const [, name, body] of source.matchAll(
  /export function (\w+)\([^)]*\): void \{\s*while \(blocks--\) \{([\s\S]*?)\n  \}\n\}/g,
)) {
  const store = body.match(/([\s\S]*?)v128\.store\(dst, (.+)\);/);
  assert.ok(store, name);
  const [, setup, expression] = store;
  const offsets = [...expression.matchAll(/v128\.load\(a, (\d+)\)/g)].map((m) =>
    Number(m[1]),
  );
  const dir = out + "/" + name;
  mkdirSync(dir, { recursive: true });
  const helpers = [
    "export { " +
      name +
      ' as ordered } from "../../../../corpora/applications/buffers";',
    "export const readsB = " + /v128\.load\(b\)/.test(expression) + ";",
    "export const lookahead: u64 = " + Math.max(0, ...offsets) + ";",
    "@inline export function value(dst: usize, a: usize, b: usize): v128 {",
    setup + "return " + expression + ";",
    "}",
  ].join("\n");
  writeFileSync(dir + "/operation.ts", helpers);
  writeFileSync(dir + "/schedule.ts", template);
  entries.push(
    "export { schedule as " + name + ' } from "./' + name + '/schedule";',
  );
}
assert.equal(entries.length, 13);
writeFileSync(out + "/index.ts", entries.join("\n"));
execFileSync("node_modules/.bin/asc", [
  out + "/index.ts",
  "--config",
  "none",
  "--enable",
  "simd",
  "-O3",
  "-o",
  "build/corpora/stream-order.wasm",
]);
execFileSync(
  process.execPath,
  [
    "corpora/check.mjs",
    "build/corpora/stream-order.wasm",
    "build/corpora/index-native.wasm",
  ],
  { stdio: "inherit" },
);
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs"], {
  stdio: "inherit",
});
