import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
export function packScanNeedles(m, mask, pointer, group) {
    if (mask.op !== b.BitmaskVecI16x8)
        return;
    const needles = [];
    let scratch = -1, align = 0;
    function parse(expr) {
        const n = b.getExpressionInfo(expr);
        if (n.id !== b.BinaryId)
            return false;
        if (n.op === b.OrVec128)
            return parse(n.left) && parse(n.right);
        if (n.op !== b.EqVecI16x8 || needles.length >= 8)
            return false;
        const k = integerSplat(m, n.right, 16);
        if (!k || k >= 255)
            return false;
        let input = b.getExpressionInfo(n.left);
        if (!needles.length) {
            if (input.id === b.LocalSetId) {
                const tee = input;
                if (!tee.isTee)
                    return false;
                scratch = tee.index;
                input = b.getExpressionInfo(tee.value);
            }
            const load = input;
            if (input.id !== b.LoadId ||
                load.bytes !== 16 ||
                load.offset ||
                load.isAtomic ||
                load.type !== b.v128)
                return false;
            const addr = b.getExpressionInfo(load.ptr);
            if (addr.id !== b.LocalGetId || addr.index !== pointer)
                return false;
            align = load.align;
        }
        else if (input.id !== b.LocalGetId ||
            input.index !== scratch)
            return false;
        needles.push(k);
        return true;
    }
    if (!parse(mask.value))
        return;
    const load = (i) => m.v128.load(i * 16, align, m.local.get(pointer, b.i32));
    const vectors = [];
    for (let i = 0; i < group; i += 2) {
        let packed = m.i8x16.narrow_i16x8_u(load(i), load(i + 1));
        if (needles.length > 1)
            packed = m.local.tee(scratch, packed, b.v128);
        let matches = m.i8x16.eq(packed, m.i8x16.splat(m.i32.const(needles[0])));
        for (const k of needles.slice(1))
            matches = m.v128.or(matches, m.i8x16.eq(m.local.get(scratch, b.v128), m.i8x16.splat(m.i32.const(k))));
        vectors.push(matches);
    }
    return {
        vectors,
        restore: scratch < 0 ? 0 : m.local.set(scratch, load(group - 1)),
    };
}
