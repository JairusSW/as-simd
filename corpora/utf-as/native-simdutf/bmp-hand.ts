    if (mask == 0) {
      const lead = i16x8.shr_u(inv, 12);
      const middle = v128.and(i16x8.shl(inv, 2), i16x8.splat(0x3f00));
      const firstTwo = v128.or(v128.or(lead, middle), i16x8.splat(<i16>0x80e0));
      const last = v128.or(v128.and(inv, i16x8.splat(0x3f)), i16x8.splat(0x80));
      v128.store(out, i8x16.shuffle(firstTwo, last, 0, 1, 16, 2, 3, 18, 4, 5, 20, 6, 7, 22, 17, 17, 17, 17));
      v128.store(out, i8x16.shuffle(firstTwo, last, 8, 9, 24, 10, 11, 26, 12, 13, 28, 14, 15, 30, 17, 17, 17, 17), 12);
      out += 24;
      i += 8;
      continue;
    }
