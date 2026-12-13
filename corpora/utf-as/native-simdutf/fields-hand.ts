    const s1Lo = v128.and(i16x8.shl(inv, 2), i16x8.splat(0x3f00));
    const s1Hi = i16x8.shr_u(inv, 12);
    const s2 = v128.or(s1Lo, s1Hi);
