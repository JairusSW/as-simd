import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = "build/corpora";
const names = WebAssembly.Module.exports(
  new WebAssembly.Module(readFileSync(root + "/index-native.wasm")),
)
  .filter((entry) => entry.kind === "function")
  .map((entry) => entry.name);
assert.equal(names.length, 24);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const payload = digest(
  readFileSync(
    process.argv[2] ??
      "../json-as/assembly/__benches__/payloads/twitter.min.json",
  ),
);
const output = process.argv[3] ?? "corpora/results";
const geomean = (xs) =>
  Math.exp(xs.reduce((sum, v) => sum + Math.log(v), 0) / xs.length);
const host = process.argv[4] ?? "hub";
assert.ok(["hub", "arm64"].includes(host));
const jsc = process.argv[5] === "jsc";
const suffix = jsc ? "-jsc" : "";
for (const profile of ["current-portable"+suffix, (host === "hub" ? "current-x64" : "current-arm64")+suffix])
  for (const engine of jsc ? ["bun"] : ["node", "bun"])
    for (const base of ["native", "hand"]) {
      const read = (order) => {
        const file =
          output +
          "/" + host + "-" +
          [profile, engine, base, order].join("-") +
          ".jsonl";
        const rows = readFileSync(file, "utf8")
          .trim()
          .split("\n")
          .map(JSON.parse);
        assert.equal(rows.length, names.length);
        const byName = new Map(rows.map((r) => [r.name, r]));
        return names.map((name) => {
          const r = byName.get(name);
          const pair = order === "forward" ? [base, profile] : [profile, base];
          assert.deepEqual(
            r.moduleSha256,
            pair.map((v) =>
              digest(
                readFileSync(root + "/individual/" + name + "/" + v + ".wasm"),
              ),
            ),
          );
          assert.equal(r.inputSha256, payload);
          assert.equal(r.arch, host === "hub" ? "x64" : "arm64");
          assert.equal(r.engine, engine === "node" ? "V8" : "JavaScriptCore");
          assert.equal(r.length, 65536);
          assert.equal(r.callsPerRound, 2048);
          assert.equal(r.samples.length, 9);
          const ratios = r.samples
            .map(([a, b]) => {
              assert.ok(
                a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b),
              );
              return a / b;
            })
            .sort((a, b) => a - b);
          assert.equal(r.median, ratios[4]);
          const roundMiB = (r.length * r.callsPerRound) / (1024 * 1024);
          const rates = pair.map((_, i) => {
            const times = r.samples.map((sample) => sample[i]).sort((a, b) => a - b);
            return (1000 * roundMiB) / times[4];
          });
          return { median: r.median, rates };
        });
      };
      const a = read("forward"),
        b = read("reverse");
      const ratios = names.map((name, i) => {
        const forward = a[i];
        const reverse = b[i];
        return {
          name,
          speedup: Math.sqrt(forward.median / reverse.median),
          baselineMiBps: Math.sqrt(forward.rates[0] * reverse.rates[1]),
          candidateMiBps: Math.sqrt(forward.rates[1] * reverse.rates[0]),
        };
      });
      console.log(
        JSON.stringify({
          profile,
          engine,
          base,
          baselineMiBps: geomean(ratios.map((r) => r.baselineMiBps)),
          candidateMiBps: geomean(ratios.map((r) => r.candidateMiBps)),
          mean: geomean(ratios.map((r) => r.speedup)),
          atParity: ratios.filter((r) => r.speedup >= 1).length,
          at130: ratios.filter((r) => r.speedup >= 1.3).length,
          at150: ratios.filter((r) => r.speedup >= 1.5).length,
          ratios,
        }),
      );
    }
