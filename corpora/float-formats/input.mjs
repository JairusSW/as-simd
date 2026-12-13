import { writeFileSync } from "node:fs";

// Finite FP32 and FP64 representations with varying mantissas.
const input = Buffer.alloc(1048576);
let state = 0x46345038;
for (let offset = 0; offset < input.length; offset += 4) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  // Clearing bit 6 keeps every 8- and 16-bit reading finite in the
  // packed dot fixture. The original fixture contains ordinary FP32s.
  input.writeUInt32LE(process.argv[3] === "dot"
    ? (state & 0xbfbfbfbf) >>> 0 : 0x3f800000 | (state & 0x003fffff), offset);
}
writeFileSync(process.argv[2], input);
