import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const destination = process.argv[2];
const source = readFileSync("corpora/flac/encode.ts", "utf8");
const table = Buffer.alloc(512);
for (let index = 0; index < 256; ++index) {
  let crc = index << 8;
  for (let bit = 0; bit < 8; ++bit) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x8005 : 0)) & 65535;
  table.writeUInt16LE(crc, index * 2);
}
const checks = [];
for (let offset = 0; offset < table.length; offset += 16) {
  const bytes = [...table.subarray(offset, offset + 16)];
  checks.push(`  mismatch = v128.or(mismatch, v128.xor(v128.load(crcTable, ${offset}), i8x16(${bytes.map(byte => byte << 24 >> 24).join(", ")})));`);
}
const check = `
function knownCrcTable(): bool {
  let mismatch = i8x16.splat(0);
${checks.join("\n")}
  return !v128.any_true(mismatch);
}
`;
const before = "  const end = subframe(p, frame + 8, n);";
assert.equal(source.split(before).length, 2);
const guardedCopy = `  if (n >= 256) {
    const limit = u64(memory.size()) << 16;
    const inputEnd = u64(p) + u64(n) * 2;
    const outputEnd = u64(dst) + 53 + u64(n) * 2;
    const tableEnd = u64(crcTable) + 512;
    if (inputEnd <= limit && outputEnd <= limit && tableEnd <= limit &&
        (inputEnd <= dst || outputEnd <= p) &&
        (inputEnd <= crcTable || tableEnd <= p) &&
        (outputEnd <= crcTable || tableEnd <= dst) &&
        (load<u64>(p) & 0x0001000100010001) != 0) {
      if (!initialized) frameChecksum(frame, frame);
      if (knownCrcTable()) {
        store<u8>(frame + 8, 2);
        const start = frame + 9;
        const seed = frameChecksum(frame, start);
        const end = start + usize(n) * 2;
        store<u16>(end, bswap<u16>(copyCrc16(p, start, n, seed, crcTable)));
        return u32(end + 2 - dst);
      }
    }
  }
`;
const testTable = "\nexport function __crcTestTable(): usize { return crcTable; }\n";
writeFileSync(join(destination, "encode.ts"),
  'import { copyCrc16 } from "./crc-copy-hand";\n' +
  source.replace(before, guardedCopy + before) + check + testTable);
writeFileSync(join(destination, "encode-control.ts"), source + testTable);
