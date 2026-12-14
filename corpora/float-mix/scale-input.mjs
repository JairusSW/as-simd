import { writeFileSync } from "node:fs";

const [out] = process.argv.slice(2);
for (const fixture of ["audio", "sparse", "full"]) {
  const input = Buffer.alloc(1048576);
  let state = 0x0fc53299;
  for (let offset = 0; offset < input.length; offset += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const sample = ((state & 0x807fffff) | ((105 + ((state >>> 24) & 15)) << 23)) >>> 0;
    const finite = (state & 0x7f800000) === 0x7f800000 ? (state ^ 0x00800000) >>> 0 : state >>> 0;
    const bits = fixture === "full" ? finite : fixture === "sparse" && offset % 1004 === 0 ? finite : sample;
    input.writeUInt32LE(bits, offset);
  }
  writeFileSync(out + "/" + fixture + ".bin", input);
}
