import { writeFileSync } from "node:fs";

const path = process.argv[2];
if (!path) throw Error("Provide an output path for the lookup input");
const bytes = new Uint8Array(65536);
let state = 0xb6d9f4a1;
for (let i = 0; i < bytes.length; ++i) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  // Mix in-range palette indices and out-of-range byte values.
  bytes[i] = state & ((state & 0x100) ? 15 : 255);
}
writeFileSync(path, bytes);
