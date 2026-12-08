import { compressCV } from "./compress";

function compressTwoByColumns(
  chunkDataPtr: usize,
  keyPtr: usize,
  baseCounter: u64,
  modeFlags: u32,
  outCvs: usize,
): bool {
  const limit = u64(memory.size()) << 16;
  const inputEnd = u64(chunkDataPtr) + 2 * CHUNK_LEN;
  const keyEnd = u64(keyPtr) + 32;
  const outEnd = u64(outCvs) + 64;
  if (inputEnd > limit || keyEnd > limit || outEnd > limit ||
      (inputEnd > outCvs && outEnd > chunkDataPtr) ||
      (keyEnd > outCvs && outEnd > keyPtr)) return false;

  // Chunks have independent chaining values. The generic kernel stays
  // available for overlapping spans and its original trap behavior.
  for (let chunk = 0; chunk < 2; ++chunk) {
    const input = chunkDataPtr + <usize>chunk * CHUNK_LEN;
    const cv = outCvs + <usize>chunk * 32;
    memory.copy(cv, keyPtr, 32);
    for (let block = 0; block < 16; ++block) {
      const flags = modeFlags | (block == 0 ? FLAG_CHUNK_START : 0) |
        (block == 15 ? FLAG_CHUNK_END : 0);
      compressCV(cv, input + <usize>block * BLOCK_LEN, baseCounter + <u64>chunk,
        BLOCK_LEN, flags, cv);
    }
  }
  return true;
}
