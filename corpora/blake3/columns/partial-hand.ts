// This version keeps the complete two-lane compressor and processes
// the other two chunks using the single-block compressor.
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

function partialBatchTree(src: usize, len: usize, dst: usize): bool {
  const groupBytes = 4 * CHUNK_LEN;
  const remaining = len % groupBytes;
  if (remaining <= 3 * CHUNK_LEN) return false;
  const limit = <u64>memory.size() << 16;
  if (<u64>src + len > limit || <u64>dst + 32 > limit) return false;
  const complete = len - remaining;
  for (let off: usize = 0; off < complete; off += groupBytes) {
    compress4Chunks(src + off, KEY_BUF_V, vChunkCounter, 0, SIMD_OUT_V);
    vPushChunkBatch(4);
  }
  const tail = src + complete;
  compress2Chunks(tail, KEY_BUF_V, vChunkCounter, 0, SIMD_OUT_V);
  handChunk(tail + 2 * CHUNK_LEN, CHUNK_LEN, vChunkCounter + 2, SIMD_OUT_V + 64);
  handChunk(tail + 3 * CHUNK_LEN, remaining - 3 * CHUNK_LEN, vChunkCounter + 3, SIMD_OUT_V + 96);
  compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V);
  compressCV(IV_PTR, SIMD_OUT_V + 64, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V + 32);
  if (vCvStackLen == 0) {
    compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, dst);
    return true;
  }
  compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, MERGE_TMP_V);
  while (vCvStackLen > 0) {
    vCvStackLen--;
    memory.copy(PARENT_BUF_V, CV_STACK_V + <usize>vCvStackLen * 32, 32);
    memory.copy(PARENT_BUF_V + 32, MERGE_TMP_V, 32);
    const root = vCvStackLen == 0;
    compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT | (root ? FLAG_ROOT : 0), root ? dst : MERGE_TMP_V);
  }
  return true;
}
