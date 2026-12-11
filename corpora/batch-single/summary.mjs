import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rows = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse);
const scanners = new Set([
  "countEscapes", "csvSpecials", "htmlTextEscapes", "uriUnreserved", "hexDigits",
  "dnaCanonical", "utf8Codepoints", "base64Alphabet", "jsonWhitespace",
  "markdownEmphasisMarkers", "httpHeaderDelimiters",
]);
const geo = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
const groups = Map.groupBy(rows, row => [row.arch, row.engine, row.size].join(":"));

for (const group of groups.values()) {
  const [{ arch, engine, size }] = group;
  const profiles = Map.groupBy(group, row => row.profile);
  const rate = name => new Map(profiles.get(name).map(row => [row.kernel, row]));
  const control = engine === "wago" ? rate("control") : undefined;
  const relative = row => row.rate / (control?.get(row.kernel).rate ?? row.baseline);
  const plain = rate("plain");
  const hand = rate("hand-batch");
  for (const profile of ["lanes2", "lanes4", "lanes8"]) {
    const results = profiles.get(profile);
    assert.equal(results.length, 24);
    const scan = results.filter(row => scanners.has(row.kernel));
    assert.equal(scan.length, scanners.size);
    const vsPlain = row => relative(row) / relative(plain.get(row.kernel));
    const vsHand = row => relative(row) / relative(hand.get(row.kernel));
    console.log(JSON.stringify({
      arch, engine, size, profile,
      scanMiBs: geo(scan.map(row => row.rate)),
      cohortMiBs: geo(results.map(row => row.rate)),
      scansVsControl: geo(scan.map(relative)),
      scansVsPlain: geo(scan.map(vsPlain)),
      scansVsHandBatch: geo(scan.map(vsHand)),
      cohortVsPlain: geo(results.map(vsPlain)),
      cohortAtLeast1_5x: results.filter(row => vsPlain(row) >= 1.5).length,
    }));
  }
}
