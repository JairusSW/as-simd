function handShortRemainder(inPtr: usize, inLen: usize, outPtr: usize): bool {
  const tail = inLen & (4 * CHUNK_LEN - 1);
  if (inLen <= 4 * CHUNK_LEN || tail == 0 || tail > 2 * CHUNK_LEN) return false;
  const limit = u64(memory.size()) << 16;
  const scratchEnd = max<usize>(
    max<usize>(CHUNK_CV_V + 32, max<usize>(BLOCK_BUF_V + 64, CV_STACK_V + MAX_DEPTH * 32)),
    max<usize>(max<usize>(PARENT_BUF_V + 64, MERGE_TMP_V + 32),
      max<usize>(max<usize>(KEY_BUF_V + 32, SIMD_OUT_V + 160), IV_PTR + 32)),
  );
  if (inPtr < scratchEnd || outPtr < scratchEnd || u64(inPtr) + inLen > limit || u64(outPtr) + 32 > limit)
    return false;
  const groups = inLen / (4 * CHUNK_LEN);
  for (let group: usize = 0; group < groups; ++group) {
    compress4Chunks(inPtr + group * (4 * CHUNK_LEN), KEY_BUF_V, u64(group) * 4, 0, SIMD_OUT_V);
    compressCV(IV_PTR, SIMD_OUT_V, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V);
    compressCV(IV_PTR, SIMD_OUT_V + 64, 0, BLOCK_LEN, FLAG_PARENT, PARENT_BUF_V + 32);
    const node = CV_STACK_V + <usize>vCvStackLen * 32;
    compressCV(IV_PTR, PARENT_BUF_V, 0, BLOCK_LEN, FLAG_PARENT, node);
    vCvStackLen++;
    vMergeSubtrees(u64(group) + 1);
  }
  vChunkCounter = u64(groups) * 4;
  vUpdate(inPtr + groups * (4 * CHUNK_LEN), tail);
  vFinalizeRoot(outPtr);
  return true;
}
