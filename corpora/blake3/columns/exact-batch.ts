// Benchmark variant for whole, unkeyed hashes of exactly two or four chunks.
function exactBatch(src: usize, len: usize, dst: usize): bool {
  if (len != 2 * CHUNK_LEN && len != 4 * CHUNK_LEN) return false;
  const limit = u64(memory.size()) << 16;
  if (u64(src) + len > limit || u64(dst) + 32 > limit) return false;
  if (len == 2 * CHUNK_LEN) {
    compress2Chunks(src, KEY_BUF_V, 0, 0, SIMD_OUT_V);
  } else {
    compress4Chunks(src, KEY_BUF_V, 0, 0, SIMD_OUT_V);
    compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V);
    compressCV(IV_PTR, SIMD_OUT_V + 64, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V + 32);
  }
  const rootBlock = len == 2 * CHUNK_LEN ? SIMD_OUT_V : PARENT_BUF_V;
  compressCV(IV_PTR, rootBlock, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, dst);
  return true;
}
