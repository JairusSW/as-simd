function handChunk(src: usize, len: usize, counter: u64, cv: usize): void {
  memory.copy(cv, KEY_BUF_V, 32);
  const last = (len - 1) / BLOCK_LEN * BLOCK_LEN;
  for (let off: usize = 0; off <= last; off += BLOCK_LEN) {
    let ptr = src + off;
    const bytes = min<usize>(BLOCK_LEN, len - off);
    if (bytes < BLOCK_LEN) {
      memory.fill(BLOCK_BUF_V, 0, BLOCK_LEN);
      memory.copy(BLOCK_BUF_V, ptr, bytes);
      ptr = BLOCK_BUF_V;
    }
    const flags = (off == 0 ? FLAG_CHUNK_START : 0) | (off == last ? FLAG_CHUNK_END : 0);
    compressCV(cv, ptr, counter, <u32>bytes, flags, cv);
  }
}
