import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const input = "build/repeated-scans/input";
mkdirSync(input, { recursive: true });
const manifest = [];
for (const length of [32, 128, 4096]) {
  for (const [shape, want] of [["full", length], ["stop", length / 2 + 2]]) {
    const bytes = Buffer.alloc(length);
    for (let offset = 0; offset < bytes.length; offset += 2) bytes.writeUInt16LE(0xaf33, offset);
    if (want < length) bytes.writeUInt16LE(0xaf32, want);
    const name = `${shape}-${length}`, file = name + ".bin";
    writeFileSync(input + "/" + file, bytes);
    manifest.push({
      name, file, dir: "", units: length, length, kernel: "tagBatch", want, work: want,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
}
writeFileSync(input + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
