import { writeFileSync } from "node:fs";

// Finite FP32 and FP64 representations with varying mantissas.
const input = Buffer.alloc(1048576);
let state = 0x46345038;
for (let offset = 0; offset < input.length; offset += 4) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  input.writeUInt32LE(0x3f800000 | (state & 0x003fffff), offset);
}
writeFileSync(process.argv[2], input);
