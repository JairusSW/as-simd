import b from "assemblyscript/binaryen";
export function immutableConstantInput(m, expr) {
    for (let depth = 0; depth < 8 && b.getExpressionId(expr) === b.GlobalGetId; depth++) {
        const { name } = b.getExpressionInfo(expr);
        const global = b.getGlobalInfo(m.getGlobal(name));
        if (global.mutable || !global.init)
            break;
        expr = global.init;
    }
    return expr;
}
export function integerSplat(m, expr, width) {
    const n = b.getExpressionInfo(immutableConstantInput(m, expr));
    if (n.id === b.ConstId) {
        const bytes = n.value;
        const size = width / 8;
        if (Array.isArray(bytes) && bytes.every((x, i) => x === bytes[i % size]))
            return bytes
                .slice(0, size)
                .reduce((value, byte, i) => value + byte * 2 ** (8 * i), 0);
    }
    if (n.id !== b.UnaryId ||
        n.op !==
            (width === 8
                ? b.SplatVecI8x16
                : width === 16
                    ? b.SplatVecI16x8
                    : b.SplatVecI32x4))
        return;
    const value = b.getExpressionInfo(immutableConstantInput(m, n.value));
    if (value.id === b.ConstId && typeof value.value === "number")
        return width === 32 ? value.value >>> 0 : value.value & ((1 << width) - 1);
    return undefined;
}
