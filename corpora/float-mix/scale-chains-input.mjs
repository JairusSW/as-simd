import { writeFileSync } from "node:fs";

const [out] = process.argv.slice(2);
for (const fixture of ["normal", "mixed", "wide", "segments"]) {
  const input = Buffer.alloc(1048576);
  let state = 0x0fc53299;
  for (let offset = 0; offset < input.length; offset += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    // These high words place both interpretations in their normal windows.
    const sample = ((state & 0x807fffff) | ((110 + ((state >>> 24) & 31)) << 23)) >>> 0;
    const finite = (state & 0x7f800000) === 0x7f800000 ? (state ^ 0x00800000) >>> 0 : state >>> 0;
    const other = offset % 508 < 8;
    // Quarter-span probes see normal values. Long runs between probes
    // let the adaptive loop exercise its handoff to the original schedule.
    const segment = offset % 16384;
    const wide = fixture === "wide" || (fixture === "mixed" && other) ||
      (fixture === "segments" && segment >= 4096 && segment < 12288);
    input.writeUInt32LE(wide ? finite : sample, offset);
  }
  writeFileSync(out + "/" + fixture + ".bin", input);
}
