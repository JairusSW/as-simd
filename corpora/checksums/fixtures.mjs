import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const root = "build/crc16-reflected/input";
mkdirSync(root, { recursive: true });
const wav = readFileSync(new URL("../flac/tone.wav", import.meta.url));
const fixtures = [64, 512, 1500, 65536].map(length => {
  const name = "audio-" + length;
  const file = name + ".bin";
  const bytes = Buffer.alloc(length);
  let want = 0;
  for (let i = 0; i < length; ++i) {
    bytes[i] = wav[i % wav.length];
    want ^= bytes[i];
    for (let bit = 0; bit < 8; ++bit) want = (want >>> 1) ^ (want & 1 ? 0xa001 : 0);
  }
  writeFileSync(root + "/" + file, bytes);
  return {
    name, file, dir: "", units: length, length, kernel: "crcBatch", want,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
});
writeFileSync(root + "/manifest.json", JSON.stringify(fixtures, null, 2) + "\n");
