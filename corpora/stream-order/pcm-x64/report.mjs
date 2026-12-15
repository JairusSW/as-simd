import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [directory] = process.argv.slice(2);
assert.ok(directory, "usage: node report.mjs RECEIPTS_DIRECTORY");

const mib = 1024 * 1024;
function median(values) {
  assert.equal(values.length, 9);
  return [...values].sort((left, right) => left - right)[4];
}

console.log("engine\tinput_bytes\tphase\tcomparison\tkernel\tbase_mib_s\tcandidate_mib_s\tspeedup");
for (const file of readdirSync(directory).filter(name => name.endsWith(".jsonl")).sort()) {
  const rows = readFileSync(join(directory, file), "utf8").trim().split("\n").map(JSON.parse);
  const [engine, phase, length] = file.split("-");
  const comparison = file.slice(`${engine}-${phase}-${length}-`.length, -6);
  for (const row of rows) {
    if (engine === "wago") {
      assert.equal(median(row.samplesNS), row.medianNS);
      assert.equal(row.bufferPhase, Number(phase));
      assert.equal(row.size, Number(length));
      const baseName = row.name.startsWith("swar-") ? "polyfill" : "plain";
      const base = rows.find(other => other.kernel === row.kernel && other.name === baseName);
      assert.ok(base && base.calls === row.calls && base.inputSha256 === row.inputSha256);
      const work = row.size * row.calls * 1e9 / mib;
      console.log([engine, length, phase, [baseName, row.name, comparison].join("-"), row.kernel,
        work / base.medianNS, work / row.medianNS, base.medianNS / row.medianNS].join("\t"));
      continue;
    }
    assert.deepEqual(row.bufferPhases, [Number(phase), Number(phase)]);
    assert.equal(row.length, Number(length));
    assert.equal(median(row.samples.map(([left, right]) => left / right)), row.median);
    const reverse = comparison.endsWith("-reverse");
    const [base, candidate] = reverse ? [1, 0] : [0, 1];
    const work = row.length * row.callsPerRound * 1000 / mib;
    const baseRate = work / median(row.samples.map(sample => sample[base]));
    const candidateRate = work / median(row.samples.map(sample => sample[candidate]));
    console.log([engine, length, phase, comparison, row.name, baseRate, candidateRate,
      reverse ? 1 / row.median : row.median].join("\t"));
  }
}
