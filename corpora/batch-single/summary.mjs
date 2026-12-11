import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
const group = rows => Map.groupBy(rows, row => [row.arch, row.engine, row.size].join(":"));
const groups = group(read(process.argv[2]));
const refinements = process.argv[3] ? group(read(process.argv[3])) : undefined;
const scanners = new Set([
  "countEscapes", "csvSpecials", "htmlTextEscapes", "uriUnreserved", "hexDigits",
  "dnaCanonical", "utf8Codepoints", "base64Alphabet", "jsonWhitespace",
  "markdownEmphasisMarkers", "httpHeaderDelimiters",
]);
const geo = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
const rates = (group, name) => new Map(group.filter(row => row.profile === name).map(row => [row.kernel, row]));
const relative = (row, control) =>
  row.rate / (control.has(row.kernel) ? control.get(row.kernel).rate : row.baseline);

for (const [key, group] of groups) {
  const [{ arch, engine, size }] = group;
  const control = rates(group, "control");
  const plain = rates(group, "plain");
  const hand = rates(group, "hand-batch");
  const choices = refinements
    ? [arch === "arm64" ? engine === "wago" ? "lanes8" : "lanes4" : engine === "wago" ? "control" : "simple"]
    : ["lanes2", "lanes4", "lanes8"];
  for (const profile of choices) {
    const source = profile === "simple" ? refinements.get(key) : group;
    const results = [...rates(source, profile).values()];
    assert.equal(results.length, 24);
    const scan = results.filter(row => scanners.has(row.kernel));
    assert.equal(scan.length, scanners.size);
    const baseline = rates(source, "control");
    const vsControl = row => relative(row, baseline);
    const vsPlain = row => vsControl(row) / relative(plain.get(row.kernel), control);
    const vsHand = row => vsControl(row) / relative(hand.get(row.kernel), control);
    console.log(JSON.stringify({
      arch, engine, size, profile,
      scanMiBs: geo(scan.map(row => row.rate)),
      cohortMiBs: geo(results.map(row => row.rate)),
      scansVsControl: geo(scan.map(vsControl)),
      scansVsPlain: geo(scan.map(vsPlain)),
      scansVsHandBatch: geo(scan.map(vsHand)),
      cohortVsPlain: geo(results.map(vsPlain)),
      cohortAtLeast1_5x: results.filter(row => vsPlain(row) >= 1.5).length,
    }));
  }
}
