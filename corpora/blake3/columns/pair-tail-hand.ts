function handPairTail(src: usize, len: usize, dst: usize): bool {
  if (len <= CHUNK_LEN || len >= 2 * CHUNK_LEN) return false;
  const limit = u64(memory.size()) << 16;
  if (u64(src) + len > limit || u64(dst) + 32 > limit) return false;
  handChunk(src, CHUNK_LEN, 0, SIMD_OUT_V);
  handChunk(src + CHUNK_LEN, len - CHUNK_LEN, 1, SIMD_OUT_V + 32);
  compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT | FLAG_ROOT, dst);
  return true;
}
