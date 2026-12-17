import { writeFileSync } from "node:fs";

// Finite FP32 and FP64 representations with varying mantissas.
const fixture = process.argv[3];
const pairSpan = fixture === "fp4-pairs" ? Number(process.argv[4]) : 0;
if (fixture === "fp4-pairs" && ![65536, 1048576].includes(pairSpan)) throw Error("invalid FP4 pair span");
const input = Buffer.alloc(pairSpan ? 2 * pairSpan + 16 :
  fixture === "signal" ? 2 * 1048576 + 16 : 1048576);
let state = 0x46345038;
function nextBits() {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state >>> 0;
}
if (fixture === "pair-lookup-normal") {
  // A three-byte group contains complete FP4, FP6 and FP8 groups.
  // Keep both signs but exclude zero, subnormal and non-finite codes.
  for (let offset = 0; offset + 2 < input.length;) {
    const bits = nextBits();
    const fp4 = [0, 4, 8, 12, 16, 20].every(shift => ((bits >>> shift) & 7) >= 2);
    const fp6 = [0, 6, 12, 18].every(shift => ((bits >>> shift) & 31) >= 8);
    const fp8 = [0, 8, 16].every(shift => {
      const magnitude = (bits >>> shift) & 127;
      return magnitude >= 8 && magnitude <= 123;
    });
    if (fp4 && fp6 && fp8) {
      input.writeUIntLE(bits & 0xffffff, offset, 3);
      offset += 3;
    }
  }
  writeFileSync(process.argv[2], input);
  process.exit(0);
}
for (let offset = 0; offset < input.length; offset += 4) {
  nextBits();
  if (fixture === "nan-masks-finite" || fixture === "nan-masks-nonfinite") {
    const sign = state & 0x80000000;
    const exponent = 96 + ((state >>> 23) & 63);
    const finite = sign | (exponent << 23) | (state & 0x007fffff);
    // Preserve a mix of signaling and quiet payloads, as well as infinity.
    const special = sign | 0x7f800000 | ((offset & 32) === 0 ? state & 0x007fffff : 0);
    input.writeUInt32LE((fixture === "nan-masks-nonfinite" && (offset & 12) === 0 ? special : finite) >>> 0, offset);
    continue;
  }
  if (fixture === "signal") {
    // Keep both FP32 halves and FP64 words finite with useful signed values.
    if ((offset & 7) === 0) {
      input.writeDoubleLE((state % 2047) / 8, offset);
      input.writeFloatLE(((state >> 16) % 2047) / 32, offset);
    }
    continue;
  }
  if (fixture === "fp8-convert" || fixture === "bf16-encode" || fixture === "pair-lookup") {
    // Sample raw bits, including both signs and all exponents.
    input.writeUInt32LE(state >>> 0, offset);
    continue;
  }
  if (fixture === "fp16-encode") {
    // Bring the subnormal, normal, and overflow paths into the same buffer.
    const exponent = 95 + ((state >>> 24) % 55);
    const bits = (state & 0x807fffff) | (exponent << 23);
    input.writeUInt32LE(bits >>> 0, offset);
    continue;
  }
  if (fixture === "fp16") {
    for (let lane = 0; lane < 2; ++lane) {
      const code = (state >>> (lane * 16)) & 0xffff;
      // Keep signs, subnormals, and the full finite exponent range.
      const finite = (code & 0x7c00) === 0x7c00 ? code ^ 0x0400 : code;
      input.writeUInt16LE(finite, offset + lane * 2);
    }
    continue;
  }
  if (fixture === "fp4-dot") {
    // This byte range keeps both signed nibbles and finite, modest MX scales.
    for (let i = 0; i < 4; ++i) input[offset + i] = 80 + ((state >>> (8 * i)) & 255) % 96;
    continue;
  }
  if (pairSpan) {
    const scales = Math.floor(pairSpan / 17);
    for (let i = 0; i < 4; ++i) {
      const index = offset + i;
      const byte = (state >>> (8 * i)) & 255;
      const right = index - pairSpan - 16;
      input[index] = index < scales || (right >= 0 && right < scales) ? 115 + byte % 24 : byte;
    }
    continue;
  }
  if (fixture === "mx-encode") {
    // Vary the block scale as well as exponent distances within the block.
    const exponent = 30 + ((offset >>> 7) % 190) + ((state >>> 24) & 15);
    input.writeUInt32LE(((state & 0x807fffff) | (exponent << 23)) >>> 0, offset);
    continue;
  }
  if (fixture === "mx-decode") {
    // Finite FP8 encodings and finite scales on both sides of one.
    for (let i = 0; i < 4; ++i) {
      const byte = 97 + ((state >>> (8 * i)) & 255) % 60;
      input[offset + i] = byte >= 124 && byte <= 127 ? byte - 4 : byte;
    }
    continue;
  }
  if (fixture === "mx") {
    // Use finite raw FP8 codes and modest scales throughout both spans.
    for (let i = 0; i < 4; ++i) {
      const byte = 113 + ((state >>> (8 * i)) & 255) % 28;
      input[offset + i] = byte === 127 ? 128 : byte;
    }
    continue;
  }
  // Clearing bit 6 keeps every 8- and 16-bit reading finite in the
  // packed dot fixture. The original fixture contains ordinary FP32s.
  const bits = fixture === "dot" ? state & 0xbfbfbfbf :
    fixture === "convert" ? (state & 0x807fffff) | ((105 + (state >>> 27)) << 23) :
      0x3f800000 | (state & 0x003fffff);
  input.writeUInt32LE(bits >>> 0, offset);
}
if (fixture === "fp16-encode") {
  const edges = [
    0, 0x80000000, 1, 0x80000001, 0x7f800000, 0xff800000, 0x7f801234, 0xffc09876,
    0x32ffffff, 0x33000000, 0x33000001, 0xb3000000, 0xb3000001,
    0x387fdfff, 0x387fe000, 0x387fe001, 0x38800000,
    0x477fefff, 0x477ff000, 0x477ff001, 0xc77fefff, 0xc77ff000, 0xc77ff001,
  ];
  edges.forEach((bits, i) => input.writeUInt32LE(bits, i * 4));
}
writeFileSync(process.argv[2], input);
