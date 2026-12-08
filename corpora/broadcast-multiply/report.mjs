import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, receipts = "corpora/results"] = process.argv.slice(2);
const modules = "build/corpora/broadcast-multiply/" + arch;
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const hash = (variant) => sha(join(modules, variant + ".wasm"));
const inputSha256 = sha(payload);
const load = (file) =>
  readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = (xs) => [...xs].sort((a, b) => a - b)[4];
const stem = "broadcast-multiply-" + arch + "-";
for (const file of readdirSync(receipts).filter(
  (f) => f.startsWith(stem) && /-forward(?:-\d+)?\.jsonl$/.test(f),
)) {
  const forward = load(file);
  const reverse = load(file.replace("-forward", "-reverse"));
  assert.equal(forward.length, reverse.length);
  const key = file.slice(stem.length).replace(/-forward(?:-\d+)?\.jsonl$/, "");
  const wago = key.endsWith("wago");
  for (const [i, a] of forward.entries()) {
    const r = wago
      ? reverse.find((row) => row.name === a.name && row.kernel === a.kernel)
      : reverse[i];
    for (const row of [a, r]) {
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.arch, wago && arch === "x64" ? "amd64" : arch);
      if (wago) {
        assert.equal(row.sha256, hash(row.name));
        assert.equal(row.wagoRevision, a.wagoRevision);
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      } else {
        assert.equal(row.samples.length, 9);
        assert.equal(row.median, median(row.samples.map(([b, c]) => b / c)));
      }
    }
    if (wago) {
      const rate =
        (a.calls * a.size * 1e9) /
        (1048576 * Math.sqrt(a.medianNS * r.medianNS));
      console.log(
        JSON.stringify({ key, name: a.kernel, profile: a.name, rate }),
      );
    } else {
      assert.equal(a.name, r.name);
      assert.equal(a.length, r.length);
      assert.equal(a.callsPerRound, r.callsPerRound);
      const fit = key.match(/^(.*)-(?:node|bun)$/);
      assert.ok(fit, key);
      const hashes = [hash("0"), hash(fit[1])];
      assert.deepEqual(a.moduleSha256, hashes);
      assert.deepEqual(r.moduleSha256, [...hashes].reverse());
      const rate = (j) =>
        (a.callsPerRound * a.length * 1000) /
        (1048576 *
          Math.sqrt(
            median(a.samples.map((x) => x[j])) *
              median(r.samples.map((x) => x[1 - j])),
          ));
      console.log(
        JSON.stringify({
          key,
          name: a.name,
          length: a.length,
          control: rate(0),
          candidate: rate(1),
          speedup: Math.sqrt(a.median / r.median),
        }),
      );
    }
  }
}
