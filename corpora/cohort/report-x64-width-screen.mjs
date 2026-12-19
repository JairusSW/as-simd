import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import binaryen from "assemblyscript/binaryen";

const dir = resolve(process.argv[2] ?? "build/x64-width-screen");
const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8"));
const profiles = ["plain", "hand", "wago", "width2", "width8", "width16"];
const changed = [
  "pcmMix",
  "pcmResidual",
  "lumaBlend",
  "morphologyHorizontalMax",
  "bitmapDifference",
  "raidParity",
];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inputHash = hash(readFileSync(`${dir}/input.bin`));
const modules = new Map();
for (const profile of profiles) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  assert.equal(hash(bytes), manifest.hashes[profile]);
  const module = binaryen.readBinary(bytes);
  const bodies = new Map();
  for (let i = 0; i < module.getNumExports(); i++) {
    const item = binaryen.getExportInfo(module.getExportByIndex(i));
    if (item.kind === binaryen.ExternalFunction && !item.name.startsWith("__"))
      bodies.set(
        item.name,
        binaryen.emitText(
          binaryen.getFunctionInfo(module.getFunction(item.value)).body,
        ),
      );
  }
  module.dispose();
  modules.set(profile, bodies);
}
assert.equal(modules.get("wago").size, 24);
for (const profile of profiles.slice(3)) {
  const differences = [...modules.get("wago")]
    .filter(([name, body]) => modules.get(profile).get(name) !== body)
    .map(([name]) => name)
    .sort();
  assert.deepEqual(
    differences,
    [...changed].sort(),
    `${profile} changed an unexpected body`,
  );
}
const geomean = (values) =>
  Math.exp(
    values.reduce((sum, value) => sum + Math.log(value), 0) / values.length,
  );
const revision = "227dfd64ddb3760ae8547eb69a27da38c6cd8676";
for (const size of [65536, 1048576]) {
  const rows = new Map();
  for (const order of ["forward", "reverse"]) {
    const lines = readFileSync(`${dir}/results/${order}-${size}.jsonl`, "utf8")
      .trim()
      .split("\n");
    assert.equal(lines.length, 24 * profiles.length);
    for (const line of lines) {
      const row = JSON.parse(line);
      assert.equal(row.arch, "amd64");
      assert.equal(row.bufferPhase, 0);
      assert.equal(row.order, order);
      assert.equal(row.size, size);
      assert.equal(row.calls * size, 33554432);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.wagoRevision, revision);
      assert.equal(row.sha256, manifest.hashes[row.name]);
      assert.ok(modules.get(row.name)?.has(row.kernel));
      assert.equal(row.samplesNS.length, 9);
      assert.equal(row.medianNS, [...row.samplesNS].sort((a, b) => a - b)[4]);
      const key = `${row.kernel}:${row.name}`;
      const entry = rows.get(key) ?? {};
      assert.equal(entry[order], undefined, key);
      entry[order] = row;
      rows.set(key, entry);
    }
  }
  assert.equal(rows.size, 24 * profiles.length);
  const rate = (kernel, profile) => {
    const { forward, reverse } = rows.get(`${kernel}:${profile}`);
    assert.ok(forward && reverse);
    return (
      (33554432 * 1e9) /
      (1048576 * Math.sqrt(forward.medianNS * reverse.medianNS))
    );
  };
  const ratios = Object.fromEntries(
    profiles
      .slice(3)
      .map((profile) => [
        profile,
        geomean(
          changed.map((kernel) => rate(kernel, profile) / rate(kernel, "wago")),
        ),
      ]),
  );
  console.log(
    JSON.stringify({
      size,
      sixMapRatio: ratios,
      kernels: changed.map((kernel) => ({
        kernel,
        baselineMiBs: rate(kernel, "wago"),
        vsHand: rate(kernel, "wago") / rate(kernel, "hand"),
        ratios: Object.fromEntries(
          profiles
            .slice(3)
            .map((profile) => [
              profile,
              rate(kernel, profile) / rate(kernel, "wago"),
            ]),
        ),
      })),
    }),
  );
}
