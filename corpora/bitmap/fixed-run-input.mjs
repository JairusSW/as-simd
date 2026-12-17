import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const [file, lengthArg, kernel, layout] = process.argv.slice(2);
const length = Number(lengthArg);
assert.ok(length === 65536 || length === 1048576);
assert.ok(["late", "dense"].includes(layout));
const input = Buffer.alloc(length);
for (let byte = 0; byte < length; byte += 4) {
  const active = layout === "dense" || byte < length / 8 || (byte >= length / 2 && byte < length * 5 / 8);
  const index = byte >>> 2;
  const pulse = 1 + index % 101;
  switch (kernel) {
    case "pcmMagnitude": {
      const sample = active ? -pulse : pulse;
      input.writeInt16LE(sample, byte);
      input.writeInt16LE(sample * 3, byte + 2);
      break;
    }
    case "depthClamp": {
      const depth = active ? 4095 + pulse : 1000 + pulse;
      input.writeUInt16LE(depth, byte);
      input.writeUInt16LE(depth * 2, byte + 2);
      break;
    }
    case "pixelMask":
      input.fill(active ? 128 | pulse : pulse, byte, byte + 4);
      break;
    case "floatEnvelope":
      input.writeFloatLE((active ? -pulse : pulse) / 16, byte);
      break;
    case "lumaBrightness":
      input.fill(active ? pulse : 255, byte, byte + 4);
      break;
    case "thresholdImage":
      input.fill(active ? pulse : (index & 1) * 255, byte, byte + 4);
      break;
    default:
      throw new Error(`Unknown map ${kernel}`);
  }
}
writeFileSync(file, input);
