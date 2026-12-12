// Traverse a complete group tree depth first. Each level gets a separate
// scratch block so the left result survives the right subtree.
function hashBatchTree(src: usize, groups: u32, first: u32, dst: usize, depth: u32): void {
  if (groups == 1) {
    compress4Chunks(src, KEY_BUF_V, <u64>first * 4, 0, SIMD_OUT_V);
    compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V);
    compressCV(IV_PTR, SIMD_OUT_V + 64, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V + 32);
    compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, dst);
    return;
  }
  const left = u32(1) << (31 - clz(groups - 1));
  const right = src + <usize>left * (4 * CHUNK_LEN);
  const pair = CV_STACK_V + <usize>depth * 64;
  hashBatchTree(src, left, first, pair, depth + 1);
  hashBatchTree(right, groups - left, first + left, pair + 32, depth + 1);
  compressCV(IV_PTR, pair, 0, BLOCK_LEN, FLAG_PARENT | (depth == 0 ? FLAG_ROOT : 0), dst);
}

function wholeBatchTree(src: usize, len: usize, dst: usize): bool {
  const bytesPerGroup = 4 * CHUNK_LEN;
  if (len < 2 * bytesPerGroup || len % bytesPerGroup != 0) return false;
  const limit = u64(memory.size()) << 16;
  if (u64(src) + len > limit || u64(dst) + 32 > limit) return false;
  hashBatchTree(src, <u32>(len / bytesPerGroup), 0, dst, 0);
  return true;
}
