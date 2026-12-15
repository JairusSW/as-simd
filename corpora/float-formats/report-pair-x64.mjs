import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [directory, input = "pair-lookup-input.bin"] = process.argv.slice(2);
assert.ok(directory, "usage: node report-pair-x64.mjs RECEIPTS [INPUT]");
const hashes = new Map(readFileSync(join(directory, "inputs.sha256"), "utf8").trim().split("\n").map(line => {
  const [hash, path] = line.split(/\s+/);
  return [path, hash];
}));
const bytesPerValue = new Map([
  ["fp4Decode", 0.5], ["e2m3Decode", 0.75], ["e3m2Decode", 0.75],
  ["e4m3Decode", 1], ["e5m2Decode", 1],
]);
function median(values) {
  assert.equal(values.length, 9);
  return [...values].sort((a, b) => a - b)[4];
}

console.log("engine\toutput_bytes\tcomparison\torder\tkernel\tbaseline_mib_s\tcandidate_mib_s\tspeedup");
for (const file of readdirSync(directory).filter(name => name.endsWith(".jsonl")).sort()) {
  const rows = readFileSync(join(directory, file), "utf8").trim().split("\n").map(JSON.parse);
  const [engine, output, ...comparison] = file.slice(0, -6).split("-");
  const order = comparison.pop();
  assert.ok(order === "forward" || order === "reverse");
  assert.equal(new Set(rows.map(row => row.kernel ?? row.name)).size, bytesPerValue.size);
  for (const row of rows) {
    const kernel = row.kernel ?? row.name;
    assert.ok(bytesPerValue.has(kernel), kernel);
    const divisor = 4 / bytesPerValue.get(kernel);
    assert.equal(row.inputSha256, hashes.get(input));
    assert.equal(row.size ?? row.length, Number(output));
    if (engine === "wago") {
      assert.equal(row.bufferPhase, 0);
      assert.equal(row.order, order);
      assert.equal(row.sha256, hashes.get(`wago/${row.name}.wasm`));
      assert.equal(row.medianNS, median(row.samplesNS));
      const control = ["fp4", "packed", "signed", "signed-padded"].includes(row.name) ? "prior" : "plain";
      const base = rows.find(other => other.kernel === kernel && other.name === control);
      assert.ok(base && base.calls === row.calls);
      const work = row.size * row.calls * 1e9 / (1048576 * divisor);
      console.log([engine, output, control + ":" + row.name, order, kernel,
        work / base.medianNS, work / row.medianNS, base.medianNS / row.medianNS].join("\t"));
      continue;
    }
    const [baseline, candidate] = comparison.join("-").match(/^(plain|native|prior|hand)-(.+)$/).slice(1);
    const indices = order === "forward" ? [0, 1] : [1, 0];
    for (const [i, name] of [baseline, candidate].entries())
      assert.equal(row.moduleSha256[indices[i]], hashes.get(`${engine}/${name}.wasm`));
    assert.deepEqual(row.bufferPhases, [0, 0]);
    const ratio = median(row.samples.map(([left, right]) => left / right));
    assert.equal(ratio, row.median);
    const work = row.length * row.callsPerRound * 1000 / (1048576 * divisor);
    const rates = indices.map(i => work / median(row.samples.map(sample => sample[i])));
    console.log([engine, output, baseline + ":" + candidate, order, kernel,
      ...rates, order === "forward" ? ratio : 1 / ratio].join("\t"));
  }
}
