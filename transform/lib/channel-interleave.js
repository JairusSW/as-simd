import b from "assemblyscript/binaryen";
export function widenChannelShuffle(m, expr) {
    const { left, right, mask } = b.getExpressionInfo(expr);
    const start = mask[0];
    if (start !== 0 && start !== 8)
        return expr;
    for (const bytes of [1, 2]) {
        if (!mask.every((lane, i) => {
            const element = Math.floor(i / bytes);
            return lane === start + (element & 1) * 16 + (element >> 1) * bytes + i % bytes;
        }))
            continue;
        const extend = (input) => bytes === 1
            ? (start ? m.i16x8.extend_high_i8x16_u(input) : m.i16x8.extend_low_i8x16_u(input))
            : (start ? m.i32x4.extend_high_i16x8_u(input) : m.i32x4.extend_low_i16x8_u(input));
        const place = (input, high) => {
            if (b.getExpressionId(input) === b.ConstId) {
                const value = b.getExpressionInfo(input).value;
                return m.v128.const(Array.from({ length: 16 }, (_, i) => {
                    const upper = i % (2 * bytes) >= bytes;
                    const source = start + Math.floor(i / (2 * bytes)) * bytes + i % bytes;
                    return upper === high ? value[source] : 0;
                }));
            }
            const widened = extend(input);
            if (!high)
                return widened;
            return bytes === 1 ? m.i16x8.shl(widened, m.i32.const(8)) :
                m.i32x4.shl(widened, m.i32.const(16));
        };
        return m.v128.or(place(left, false), place(right, true));
    }
    return expr;
}
