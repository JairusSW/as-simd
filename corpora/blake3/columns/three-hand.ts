// Keep the third chunk on the scalar compressor and fold the first pair
// in SIMD. The bit pattern test selects only three-leaf suffixes.
function threeChunkTail(src: usize, len: usize, dst: usize): bool {
  const remaining = len % (4 * CHUNK_LEN);
  if (remaining <= 2 * CHUNK_LEN || remaining > 3 * CHUNK_LEN) return false;
  const limit = u64(memory.size()) << 16;
  if (u64(src) + len > limit || u64(dst) + 32 > limit) return false;
  const complete = len - remaining;
  for (let off: usize = 0; off < complete; off += 4 * CHUNK_LEN) {
    compress4Chunks(src + off, KEY_BUF_V, vChunkCounter, 0, SIMD_OUT_V);
    vPushChunkBatch(4);
  }
  const tail = src + complete;
  compress2Chunks(tail, KEY_BUF_V, vChunkCounter, 0, SIMD_OUT_V);
  handChunk(tail + 2 * CHUNK_LEN, remaining - 2 * CHUNK_LEN, vChunkCounter + 2, PARENT_BUF_V + 32);
  compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V);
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
