export function stripAffineFloatClamp(value, floor, ceiling, conversionLimit, operation) {
    const affine = [];
    let outer = operation(value);
    while (outer && (outer.op === "mul" || outer.op === "add" || outer.op === "sub")) {
        if (!Number.isFinite(outer.literal) || outer.op === "mul" && outer.literal === 0 ||
            affine.length === 3)
            return;
        affine.push(outer);
        outer = operation(outer.input);
    }
    if (!affine.length || !outer || outer.op !== "min" && outer.op !== "max")
        return;
    const inner = operation(outer.input);
    if (!inner || inner.op !== (outer.op === "max" ? "min" : "max"))
        return;
    let low = outer.op === "max" ? outer.literal : inner.literal;
    let high = outer.op === "min" ? outer.literal : inner.literal;
    if (!Number.isFinite(low) || !Number.isFinite(high) || low >= high)
        return;
    const evaluate = ({ op, literal, literalFirst }, x) => Math.fround(op === "mul" ? x * literal : op === "add" ? x + literal : literalFirst ? literal - x : x - literal);
    for (let i = affine.length - 1; i >= 0; i--) {
        const stage = affine[i];
        const fromLow = evaluate(stage, low), fromHigh = evaluate(stage, high);
        low = Math.min(fromLow, fromHigh);
        high = Math.max(fromLow, fromHigh);
    }
    if (!(low <= floor && high >= ceiling && high <= conversionLimit))
        return;
    let result = inner.input;
    for (let i = affine.length - 1; i >= 0; i--)
        result = affine[i].replaceInput(result);
    return result;
}
