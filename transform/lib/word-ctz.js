import b from "assemblyscript/binaryen";
const raw = b;
export function inlineCtz(m, func, word, width) {
    const type = width === 32 ? b.i32 : b.i64;
    const integer = width === 32 ? m.i32 : m.i64;
    let value = word;
    let repeat;
    const kind = b.getExpressionId(word);
    if (kind === b.LocalGetId || kind === b.ConstId)
        repeat = m.copyExpression(word);
    else {
        const slot = raw._BinaryenFunctionAddVar(func, type);
        value = m.local.tee(slot, word, type);
        repeat = m.local.get(slot, type);
    }
    const trailing = integer.and(integer.sub(value, integer.const(1)), integer.xor(repeat, integer.const(-1)));
    return integer.sub(integer.const(width), integer.clz(trailing));
}
