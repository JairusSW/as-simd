import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const [input, output] = process.argv.slice(2);
const { statuses } = JSON.parse(readFileSync(input, "utf8"));
assert.ok(statuses.length);
const rows = [["id", "time", "language", "text"], ...statuses.map(tweet => [
  tweet.id_str, tweet.created_at, tweet.lang, tweet.text,
])];
const csv = rows.map(row => row.map(cell => '"' + String(cell ?? "").replaceAll('"', '""') + '"').join(","));
writeFileSync(output, csv.join("\r\n") + "\r\n");
