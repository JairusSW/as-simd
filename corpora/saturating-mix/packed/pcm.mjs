import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { samples } from "../../flac/input.mjs";

const [dir] = process.argv.slice(2);
mkdirSync(dir, {recursive: true});
const full = samples(readFileSync("corpora/flac/tone.wav"), 32768, 0);
const loud = Buffer.from(full);
for (let i = 0; i < loud.length; i += 2) {
  loud.writeInt16LE(Math.min(32767, Math.max(-32768, full.readInt16LE(i) * 6)), i);
}
writeFileSync(dir + "/tone.pcm", full);
writeFileSync(dir + "/loud.pcm", loud);
const noise = Buffer.alloc(full.length);
let state = 0x70636d21;
for (let i = 0; i < noise.length; i += 2) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  noise.writeUInt16LE(state & 0xffff, i);
}
writeFileSync(dir + "/noise.pcm", noise);
