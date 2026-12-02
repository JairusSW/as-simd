import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Compare throughput of candidate versus baseline using paired rounds.
for (const file of process.argv.slice(2)) {
  const rows = readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
  assert.ok(rows.length > 0);
  const ratios = rows.map(({ name, samples, median }) => {
    const pairs = samples.map(([a, b]) => a / b).sort((a, b) => a - b);
    assert.ok(pairs.every((n) => Number.isFinite(n) && n > 0));
    const middle = Math.floor(pairs.length / 2);
    const ratio =
      pairs.length % 2
        ? pairs[middle]
        : (pairs[middle - 1] + pairs[middle]) / 2;
    assert.equal(ratio, median, name);
    return ratio;
  });
  const mean = Math.exp(
    ratios.reduce((sum, value) => sum + Math.log(value), 0) / ratios.length,
  );
  console.log(file);
  for (const [i, row] of rows.entries()) {
    const label = row.name ?? row.phase ?? (row.decode ? "decode" : "encode");
    console.log("  " + label.padEnd(27) + ratios[i].toFixed(3) + "×");
  }
  console.log("  Geometric mean             " + mean.toFixed(3) + "×");
  console.log(
    "  At least 1.30×             " +
      ratios.filter((x) => x >= 1.3).length +
      "/" +
      rows.length,
  );
  console.log(
    "  At least 1.50×             " +
      ratios.filter((x) => x >= 1.5).length +
      "/" +
      rows.length,
  );
}
if (process.argv.length < 3) {
  console.error("Usage: node corpora/report.mjs RESULT.jsonl [...]");
  process.exitCode = 1;
}
