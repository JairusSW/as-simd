// Compose three steps of the 64-bit LCG used by PCG, keeping full lane width.
export function pcgAdvance(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(
      dst + offset,
      i64x2.add(
        i64x2.mul(
          i64x2.add(
            i64x2.mul(
              i64x2.add(
                i64x2.mul(x, i64x2.splat(6364136223846793005)),
                i64x2.splat(1442695040888963407),
              ),
              i64x2.splat(6364136223846793005),
            ),
            i64x2.splat(1442695040888963407),
          ),
          i64x2.splat(6364136223846793005),
        ),
        i64x2.splat(1442695040888963407),
      ),
    );
  }
}

// Advance four independent 32-bit LCG states by four draws per block.
export function lcgAdvance(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(
      dst + offset,
      i32x4.add(
        i32x4.mul(
          i32x4.add(
            i32x4.mul(
              i32x4.add(
                i32x4.mul(
                  i32x4.add(
                    i32x4.mul(x, i32x4.splat(1664525)),
                    i32x4.splat(1013904223),
                  ),
                  i32x4.splat(1664525),
                ),
                i32x4.splat(1013904223),
              ),
              i32x4.splat(1664525),
            ),
            i32x4.splat(1013904223),
          ),
          i32x4.splat(1664525),
        ),
        i32x4.splat(1013904223),
      ),
    );
  }
}

// Fixed-point calibration of wrapping phases across three coordinate systems.
export function encoderPhase(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(
      dst + offset,
      i16x8.sub(
        i16x8.mul(
          i16x8.add(
            i16x8.mul(
              i16x8.add(i16x8.mul(x, i16x8.splat(17)), i16x8.splat(831)),
              i16x8.splat(-43),
            ),
            i16x8.splat(99),
          ),
          i16x8.splat(3),
        ),
        i16x8.splat(202),
      ),
    );
  }
}

// Rebase an inverted 8-bit phase and move its zero for the output encoding.
export function channelPhase(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(
      dst + offset,
      i8x16.add(
        i8x16.sub(i8x16.splat(107), i8x16.add(x, i8x16.splat(73))),
        i8x16.splat(85),
      ),
    );
  }
}
