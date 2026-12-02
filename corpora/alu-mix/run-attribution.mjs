import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [order, payload] = process.argv.slice(2);
assert.ok(["forward", "reverse"].includes(order));
const root = "build/corpora/mix-attribution";
for (const line of readFileSync(root + "/modules.jsonl", "utf8").trim().split("\n")) {
  const row = JSON.parse(line);
  if (row.off === row.default) continue;
  const modules = ["off", "default"].map(mode => root + "/" + row.name + "/" + mode + ".wasm");
  if (order === "reverse") modules.reverse();
  process.stdout.write(execFileSync(process.execPath, [
    "corpora/applications/run.mjs", ...modules, payload, "65536", "134217728",
  ]));
}
