import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, receipts = "corpora/results", suite] = process.argv.slice(2);
assert.ok(suite === undefined || suite === "shifts");
const shifts = suite === "shifts";
const modules = "build/corpora/broadcast-multiply/" + arch;
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const hash = (variant, engine) => sha(join(shifts ? `build/corpora/broadcast-shift/${arch}/${engine}` : modules,
  variant + ".wasm"));
const inputSha256 = sha(payload);
const load = (file) =>
  readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = (xs) => [...xs].sort((a, b) => a - b)[4];
const stem = (shifts ? "broadcast-shift-" : "broadcast-multiply-") + arch + "-";
const files = readdirSync(receipts).filter(
  (f) => f.startsWith(stem) && /-forward(?:-\d+)?\.jsonl$/.test(f),
);
assert.ok(files.length, `no benchmark receipts found for ${stem}`);
if (shifts) {
  const comparisons = ["native", "polyfill", "unfused"].flatMap(profile =>
    ["node", "bun"].map(engine => `${profile}-${engine}`));
  comparisons.push("fused-wago");
  const sizes = new Set(files.map(file => /-(\d+)\.jsonl$/.exec(file)?.[1]));
  for (const size of sizes) {
    for (const key of comparisons)
      assert.ok(files.includes(`${stem}${key}-forward-${size}.jsonl`), `missing ${key} receipt for ${size} bytes`);
  }
}
for (const file of files) {
  const forward = load(file);
  const reverse = load(file.replace("-forward", "-reverse"));
  assert.equal(forward.length, reverse.length);
  const key = file.slice(stem.length).replace(/-forward(?:-\d+)?\.jsonl$/, "");
  const wago = key.endsWith("wago");
  if (shifts) {
    const kernels = ["gainShift", "residualShift", "gainShiftLeft"];
    const expected = wago ? kernels.flatMap(kernel =>
      ["native", "polyfill", "unfused", "fused"].map(profile => `${kernel}/${profile}`)) : kernels;
    for (const rows of [forward, reverse]) {
      assert.equal(rows.length, expected.length);
      assert.deepEqual(new Set(rows.map(row => wago ? `${row.kernel}/${row.name}` : row.name)), new Set(expected));
    }
  }
  for (const [i, a] of forward.entries()) {
    const r = wago
      ? reverse.find((row) => row.name === a.name && row.kernel === a.kernel)
      : reverse[i];
    for (const row of [a, r]) {
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.arch, wago && arch === "x64" ? "amd64" : arch);
      if (wago) {
        assert.equal(row.sha256, hash(row.name, "wago"));
        assert.equal(row.wagoRevision, a.wagoRevision);
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      } else {
        assert.equal(row.samples.length, 9);
        assert.equal(row.median, median(row.samples.map(([b, c]) => b / c)));
      }
      if (shifts) {
        const length = Number(/-(\d+)\.jsonl$/.exec(file)[1]);
        assert.equal(wago ? row.size : row.length, length);
        assert.equal(wago ? row.calls * row.size : row.callsPerRound * row.length,
          wago ? 33554432 : 16777216);
      }
    }
    if (wago) {
      const rate =
        (a.calls * a.size * 1e9) /
        (1048576 * Math.sqrt(a.medianNS * r.medianNS));
      console.log(
        JSON.stringify({ key, name: a.kernel, profile: a.name, ...(shifts && { length: a.size }), rate }),
      );
    } else {
      assert.equal(a.name, r.name);
      assert.equal(a.length, r.length);
      assert.equal(a.callsPerRound, r.callsPerRound);
      const fit = key.match(/^(.*)-(node|bun)$/);
      assert.ok(fit, key);
      const engine = fit[2] === "node" ? "v8" : "jsc";
      const hashes = shifts ? [hash(fit[1], engine), hash("fused", engine)] : [hash("0"), hash(fit[1])];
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
