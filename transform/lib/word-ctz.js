import b from "assemblyscript/binaryen";
const raw = b;
export function inlineCtz64(m, func, word) {
    let value = word;
    let repeat;
    const kind = b.getExpressionId(word);
    if (kind === b.LocalGetId || kind === b.ConstId)
        repeat = m.copyExpression(word);
    else {
        const slot = raw._BinaryenFunctionAddVar(func, b.i64);
        value = m.local.tee(slot, word, b.i64);
        repeat = m.local.get(slot, b.i64);
    }
    const trailing = m.i64.and(m.i64.sub(value, m.i64.const(1)), m.i64.xor(repeat, m.i64.const(-1)));
    return m.i64.sub(m.i64.const(64), m.i64.clz(trailing));
}
