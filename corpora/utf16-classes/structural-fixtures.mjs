import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [source, out] = process.argv.slice(2);
const units = Buffer.from(readFileSync(source, "utf8"), "utf16le");
if (!units.length) throw Error("The UTF-16 fixture is empty");
mkdirSync(out, { recursive: true });
const fixtures = [];
for (const length of [65536, 1048576]) {
  const input = Buffer.alloc(length);
  for (let i = 0; i < length; i += units.length) units.copy(input, i);
  const file = `utf16-${length}.bin`;
  writeFileSync(join(out, file), input);
  let structural = 0;
  let nonClosing = length / 2;
  for (let i = 0; i < input.length; i += 2) {
    const code = input.readUInt16LE(i);
    if (code === 93 || code === 125) --nonClosing;
    if (code === 34 || code === 91 || code === 93 || code === 123 || code === 125) ++structural;
  }
  for (const [kernel, want] of Object.entries({ structural, nonClosing })) {
    fixtures.push({ name: kernel, dir: "scan", file, kernel, length, units: length / 16, want,
      sha256: createHash("sha256").update(input).digest("hex") });
  }
}
writeFileSync(join(out, "manifest.json"), JSON.stringify(fixtures, null, 2) + "\n");
