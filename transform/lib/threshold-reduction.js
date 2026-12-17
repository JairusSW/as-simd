import b from "assemblyscript/binaryen";
import { wholeVectorEquality } from "./vector-equality.js";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
const op = (expr, expected) => {
    const n = b.getExpressionInfo(expr);
    return n.id === b.BinaryId && n.op === expected ? n : undefined;
};
export function shareByteThreshold(m, func, first, next) {
    if (b.getExpressionId(first) !== b.IfId || b.getExpressionId(next) !== b.IfId)
        return false;
    const ascii = b.getExpressionInfo(first);
    const gate = b.getExpressionInfo(next);
    if (ascii.id !== b.IfId ||
        ascii.ifFalse ||
        gate.id !== b.IfId ||
        !leavesBranch(ascii.ifTrue))
        return false;
    const compare = b.getExpressionInfo(ascii.condition);
    let bits = 0;
    if (compare.id === b.UnaryId && compare.op === b.EqZInt32)
        bits = compare.value;
    else if (compare.id === b.BinaryId && compare.op === b.EqInt32) {
        const { left, right } = compare;
        const isZero = (v) => {
            const n = b.getExpressionInfo(v);
            return n.id === b.ConstId && n.value === 0;
        };
        bits = isZero(right) ? left : isZero(left) ? right : 0;
    }
    if (!bits)
        return false;
    const bitmask = b.getExpressionInfo(bits);
    const invalid = b.getExpressionInfo(gate.condition);
    if (bitmask.id !== b.UnaryId ||
        bitmask.op !== b.BitmaskVecI8x16 ||
        invalid.id !== b.UnaryId ||
        invalid.op !== b.AnyTrueVec128)
        return false;
    const sub = op(invalid.value, b.SubSatUVecI8x16);
    if (!sub || !op(sub.left, b.MaxUVecI8x16))
        return false;
    const used = new Set();
    let budget = 15;
    function pair(or, max) {
        if (--budget < 0)
            return 0;
        const union = op(or, b.OrVec128);
        const highest = op(max, b.MaxUVecI8x16);
        if (union && highest) {
            const a = pair(union.left, highest.left);
            const c = a && pair(union.right, highest.right);
            return c ? m.i8x16.max_u(a, c) : 0;
        }
        const seen = b.getExpressionInfo(or);
        const read = b.getExpressionInfo(max);
        if (read.id !== b.LocalGetId ||
            read.index !== seen.index ||
            used.has(read.index))
            return 0;
        if (seen.id === b.LocalSetId && seen.isTee) {
            const load = b.getExpressionInfo(seen.value);
            if (load.id !== b.LoadId || load.type !== b.v128 || load.isAtomic)
                return 0;
            if (!loadAddress(load.ptr))
                return 0;
        }
        else if (seen.id !== b.LocalGetId)
            return 0;
        used.add(read.index);
        return or;
    }
    const maximum = pair(bitmask.value, sub.left);
    if (!maximum)
        return false;
    const local = raw._BinaryenFunctionAddVar(func, b.v128);
    raw._BinaryenUnarySetValue(bits, m.local.tee(local, maximum, b.v128));
    raw._BinaryenBinarySetLeft(invalid.value, m.local.get(local, b.v128));
    return true;
}
function leavesBranch(expr) {
    const then = b.getExpressionId(expr) === b.BlockId
        ? b.getExpressionInfo(expr)
        : undefined;
    if (then?.name)
        return false;
    const last = then ? then.children.at(-1) : expr;
    if (!last)
        return false;
    const id = b.getExpressionId(last);
    if (id === b.ReturnId)
        return true;
    if (id !== b.BreakId)
        return false;
    const exit = b.getExpressionInfo(last);
    return !exit.condition;
}
function loadAddress(expr, fuel = 8) {
    if (!fuel)
        return false;
    const n = b.getExpressionInfo(expr);
    if (n.id === b.LocalGetId || n.id === b.ConstId)
        return n.type === b.i32;
    if (n.id === b.LocalSetId && n.type === b.i32)
        return loadAddress(n.value, fuel - 1);
    return (n.id === b.BinaryId &&
        n.op === b.AddInt32 &&
        loadAddress(n.left, fuel - 1) &&
        loadAddress(n.right, fuel - 1));
}
const maskWidths = new Map([
    [b.BitmaskVecI8x16, 1],
    [b.BitmaskVecI16x8, 2],
    [b.BitmaskVecI32x4, 4],
    [b.BitmaskVecI64x2, 8],
]);
const comparisonWidths = new Map();
const opcodes = b;
for (const [width, lane] of [
    [1, "I8x16"], [2, "I16x8"], [4, "I32x4"], [8, "I64x2"],
    [4, "F32x4"], [8, "F64x2"],
]) {
    for (const op of ["Eq", "Ne", "Lt", "Le", "Gt", "Ge", "LtS", "LtU",
        "LeS", "LeU", "GtS", "GtU", "GeS", "GeU"]) {
        const id = opcodes[op + "Vec" + lane];
        if (id !== undefined)
            comparisonWidths.set(id, width);
    }
}
const predicateCombiners = new Set([b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128]);
export function predicateWidth(expr, depth = 6) {
    if (!depth)
        return 0;
    const id = b.getExpressionId(expr);
    if (id === b.LocalSetId) {
        const tee = b.getExpressionInfo(expr);
        return tee.isTee ? predicateWidth(tee.value, depth - 1) : 0;
    }
    if (id === b.UnaryId) {
        const unary = b.getExpressionInfo(expr);
        return unary.op === b.NotVec128 ? predicateWidth(unary.value, depth - 1) : 0;
    }
    if (id !== b.BinaryId)
        return 0;
    const binary = b.getExpressionInfo(expr);
    return predicateCombiners.has(binary.op)
        ? Math.min(predicateWidth(binary.left, depth - 1), predicateWidth(binary.right, depth - 1))
        : comparisonWidths.get(binary.op) ?? 0;
}
function signMask(expr) {
    if (b.getExpressionId(expr) !== b.UnaryId)
        return;
    const node = b.getExpressionInfo(expr);
    const width = maskWidths.get(node.op);
    return width ? { node, width } : undefined;
}
function i32Literal(expr) {
    const value = b.getExpressionInfo(expr);
    return value.id === b.ConstId && value.type === b.i32 ? value.value : undefined;
}
export class SelectedMaskTests extends ExpressionRewriter {
    laneWidths;
    zeroOnly;
    rewrites = 0;
    constructor(m, laneWidths = 15, zeroOnly = false) {
        super(m);
        this.laneWidths = laneWidths;
        this.zeroOnly = zeroOnly;
    }
    rewrite(expr) {
        const test = b.getExpressionInfo(expr);
        let value;
        let expected;
        let equal;
        if (test.id === b.UnaryId && test.op === b.EqZInt32) {
            value = test.value;
            expected = 0;
            equal = true;
        }
        else if (test.id === b.BinaryId) {
            const { op, left, right } = test;
            if (op !== b.EqInt32 && op !== b.NeInt32)
                return expr;
            const literal = i32Literal(right);
            const comparison = literal ?? i32Literal(left);
            if (comparison === undefined)
                return expr;
            expected = comparison;
            value = literal === undefined ? right : left;
            equal = op === b.EqInt32;
        }
        else
            return expr;
        const selection = b.getExpressionInfo(value);
        if (selection.id !== b.BinaryId || selection.op !== b.AndInt32)
            return expr;
        const right = i32Literal(selection.right);
        const bits = right ?? i32Literal(selection.left);
        const mask = signMask(right === undefined ? selection.right : selection.left);
        if (bits === undefined || !mask || (mask.width & this.laneWidths) === 0 ||
            (this.zeroOnly && expected !== 0))
            return expr;
        const full = (1 << (16 / mask.width)) - 1;
        const selected = bits & full;
        if (!selected || (expected & selected) !== expected)
            return expr;
        const v = this.module.v128;
        const signBits = (lanes) => v.const(Array.from({ length: 16 }, (_, i) => (i + 1) % mask.width === 0 && (lanes & (1 << Math.floor(i / mask.width))) !== 0 ? 128 : 0));
        const vector = mask.node.value;
        const keep = signBits(selected);
        const difference = expected === selected ? v.andnot(keep, vector)
            : v.and(expected === 0 ? vector : v.xor(vector, signBits(expected)), keep);
        const any = v.any_true(difference);
        this.rewrites++;
        return equal ? this.module.i32.eqz(any) : any;
    }
}
export class FullMaskTests extends ExpressionRewriter {
    loopEquality;
    rewrites = 0;
    loopDepth = 0;
    constructor(m, loopEquality = false) {
        super(m);
        this.loopEquality = loopEquality;
    }
    visit(expr) {
        if (!this.loopEquality || !expr || b.getExpressionId(expr) !== b.LoopId)
            return super.visit(expr);
        this.loopDepth++;
        const value = super.visit(expr);
        this.loopDepth--;
        return value;
    }
    rewrite(expr) {
        const id = b.getExpressionId(expr);
        if (id !== b.BinaryId)
            return expr;
        const test = b.getExpressionInfo(expr);
        if (test.op !== b.EqInt32 && test.op !== b.NeInt32)
            return expr;
        const leftMask = signMask(test.left);
        const mask = leftMask ?? signMask(test.right);
        if (!mask)
            return expr;
        if (this.loopEquality && !this.loopDepth)
            return expr;
        const m = this.module;
        const equality = wholeVectorEquality(m, expr);
        if (equality !== expr) {
            this.rewrites++;
            return equality;
        }
        if (this.loopEquality)
            return expr;
        const other = b.getExpressionInfo(leftMask ? test.right : test.left);
        if (other.id !== b.ConstId || other.value !== (1 << (16 / mask.width)) - 1)
            return expr;
        const vector = mask.node.value;
        if (predicateWidth(vector) < mask.width)
            return expr;
        this.rewrites++;
        const all = mask.width === 1 ? m.i8x16.all_true(vector) :
            mask.width === 2 ? m.i16x8.all_true(vector) :
                mask.width === 4 ? m.i32x4.all_true(vector) : m.i64x2.all_true(vector);
        return test.op === b.EqInt32 ? all : m.i32.eqz(all);
    }
}
export class SignTests extends ExpressionRewriter {
    mode;
    rewrites = 0;
    loopDepth = 0;
    blocks = new Set();
    constructor(m, mode = "1") {
        super(m);
        this.mode = mode;
    }
    booleanMask(expr) {
        const mask = signMask(expr);
        if (!mask)
            return expr;
        const m = this.module;
        let vector = mask.node.value;
        if (this.mode === "1" || predicateWidth(vector) < mask.width) {
            if (this.mode === "predicate" || this.mode === "lazy" || this.mode === "lazy-if")
                return expr;
            const sign = m.v128.const(Array.from({ length: 16 }, (_, i) => ((i + 1) % mask.width === 0 ? 128 : 0)));
            vector = m.v128.and(vector, sign);
        }
        this.rewrites++;
        return m.v128.any_true(vector);
    }
    visitCondition(expr) {
        const rewritten = super.visitCondition(expr);
        return this.mode === "1" || this.mode === "loop-exit" ? rewritten : this.booleanMask(rewritten);
    }
    visit(expr) {
        if (this.mode !== "loop-exit" || !expr)
            return super.visit(expr);
        const id = b.getExpressionId(expr);
        if (id === b.LoopId) {
            this.loopDepth++;
            const value = super.visit(expr);
            this.loopDepth--;
            return value;
        }
        if (id === b.BlockId) {
            const { name } = b.getExpressionInfo(expr);
            if (!name)
                return super.visit(expr);
            const previous = this.blocks.has(name);
            this.blocks.add(name);
            const value = super.visit(expr);
            if (!previous)
                this.blocks.delete(name);
            return value;
        }
        return super.visit(expr);
    }
    rewrite(expr) {
        const id = b.getExpressionId(expr);
        let mask;
        let equal;
        if (id === b.BreakId && (this.mode === "lazy" || this.mode === "lazy-if" || this.mode === "loop-exit"))
            return this.delayBranchMask(expr);
        if (id === b.IfId && this.mode === "lazy-if")
            return this.delayIfMask(expr);
        if (this.mode === "loop-exit")
            return expr;
        if (id === b.UnaryId) {
            const n = b.getExpressionInfo(expr);
            if (n.op !== b.EqZInt32)
                return expr;
            mask = n.value;
            equal = true;
        }
        else if (id === b.BinaryId) {
            const n = b.getExpressionInfo(expr);
            if (n.op !== b.EqInt32 && n.op !== b.NeInt32)
                return expr;
            const zero = (value) => {
                if (b.getExpressionId(value) !== b.ConstId)
                    return false;
                return b.getExpressionInfo(value).value === 0;
            };
            mask = zero(n.right) ? n.left : zero(n.left) ? n.right : 0;
            if (!mask)
                return expr;
            equal = n.op === b.EqInt32;
        }
        else
            return expr;
        const any = this.booleanMask(mask);
        return any === mask ? expr : equal ? this.module.i32.eqz(any) : any;
    }
    delayBranchMask(expr) {
        const branch = b.getExpressionInfo(expr);
        if (branch.value || !branch.condition)
            return expr;
        if (this.mode === "loop-exit" && (!this.loopDepth || !this.blocks.has(branch.name)))
            return expr;
        const test = this.lazyMask(branch.condition);
        if (!test)
            return expr;
        const m = this.module;
        return m.if(test.any, m.block(null, [test.hit, m.br(branch.name)]), test.miss);
    }
    delayIfMask(expr) {
        const branch = b.getExpressionInfo(expr);
        const test = this.lazyMask(branch.condition);
        if (!test)
            return expr;
        const m = this.module;
        return m.if(test.any, m.block(null, [test.hit, branch.ifTrue]), branch.ifFalse ? m.block(null, [test.miss, branch.ifFalse]) : test.miss);
    }
    lazyMask(condition) {
        if (b.getExpressionId(condition) !== b.LocalSetId)
            return;
        const tee = b.getExpressionInfo(condition);
        if (!tee.isTee)
            return;
        const mask = signMask(tee.value);
        if (!mask || predicateWidth(mask.node.value) < mask.width)
            return;
        const m = this.module;
        const vector = raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
        const saved = m.local.tee(vector, mask.node.value, b.v128);
        raw._BinaryenUnarySetValue(tee.value, m.local.get(vector, b.v128));
        this.rewrites++;
        return { any: m.v128.any_true(saved), hit: m.local.set(tee.index, tee.value), miss: m.local.set(tee.index, m.i32.const(0)) };
    }
}
