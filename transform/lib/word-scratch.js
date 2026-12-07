import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
const pureIntegers = new Set([
    b.AddInt32,
    b.SubInt32,
    b.MulInt32,
    b.AndInt32,
    b.OrInt32,
    b.XorInt32,
    b.ShlInt32,
    b.ShrUInt32,
    b.ShrSInt32,
    b.RotLInt32,
    b.RotRInt32,
    b.AddInt64,
    b.SubInt64,
    b.MulInt64,
    b.AndInt64,
    b.OrInt64,
    b.XorInt64,
    b.ShlInt64,
    b.ShrUInt64,
    b.ShrSInt64,
    b.RotLInt64,
    b.RotRInt64,
    b.ExtendSInt32,
    b.ExtendUInt32,
    b.WrapInt64,
]);
export function localizeWordScratch(m) {
    if (m.getFeatures() & (b.Features.MultiMemory | b.Features.SharedEverything) ||
        (m.hasMemory() && m.getMemoryInfo().shared))
        return 0;
    const exports = new Set();
    for (let i = 0; i < m.getNumExports(); i++)
        exports.add(b.getExportInfo(m.getExportByIndex(i)).value);
    const words = new Set();
    for (let i = 0; i < m.getNumGlobals(); i++) {
        const word = b.getGlobalInfo(m.getGlobalByIndex(i));
        if (word.type === b.i64 &&
            word.mutable &&
            word.init &&
            !exports.has(word.name))
            words.add(word.name);
    }
    if (!words.size)
        return 0;
    let rewrites = 0;
    for (let i = 0; i < m.getNumFunctions(); i++) {
        const fn = m.getFunctionByIndex(i);
        const pending = new Map();
        const dead = new Map();
        const visit = (expr) => {
            if (!expr)
                return;
            const id = b.getExpressionId(expr);
            const info = () => b.getExpressionInfo(expr);
            switch (id) {
                case b.LocalGetId:
                case b.ConstId:
                case b.NopId:
                    return;
                case b.GlobalGetId:
                    pending.get(info().name)?.push(expr);
                    return;
                case b.GlobalSetId: {
                    const { name, value } = info();
                    visit(value);
                    if (!words.has(name))
                        return;
                    for (const previous of pending.get(name) ?? [])
                        dead.set(previous, name);
                    pending.set(name, [expr]);
                    return;
                }
                case b.BlockId: {
                    const { name, children } = info();
                    if (name)
                        pending.clear();
                    children.forEach(visit);
                    if (name)
                        pending.clear();
                    return;
                }
                case b.IfId: {
                    const { condition, ifTrue, ifFalse } = info();
                    visit(condition);
                    pending.clear();
                    visit(ifTrue);
                    pending.clear();
                    visit(ifFalse);
                    pending.clear();
                    return;
                }
                case b.LoopId:
                    pending.clear();
                    visit(info().body);
                    pending.clear();
                    return;
                case b.LocalSetId:
                case b.DropId:
                    visit(info().value);
                    return;
                case b.UnaryId: {
                    const { op, value } = info();
                    if (pureIntegers.has(op))
                        visit(value);
                    else
                        pending.clear();
                    return;
                }
                case b.BinaryId: {
                    const { op, left, right } = info();
                    if (pureIntegers.has(op)) {
                        visit(left);
                        visit(right);
                    }
                    else
                        pending.clear();
                    return;
                }
                case b.SelectId: {
                    const { ifTrue, ifFalse, condition } = info();
                    visit(ifTrue);
                    visit(ifFalse);
                    visit(condition);
                    return;
                }
                default:
                    pending.clear();
            }
        };
        try {
            visit(b.getFunctionInfo(fn).body);
        }
        catch {
            continue;
        }
        if (!dead.size)
            continue;
        const slots = new Map();
        for (const name of new Set(dead.values()))
            slots.set(name, raw._BinaryenFunctionAddVar(fn, b.i64));
        class Replace extends ExpressionRewriter {
            rewrite(expr) {
                const name = dead.get(expr);
                if (!name)
                    return expr;
                const slot = slots.get(name);
                rewrites++;
                return b.getExpressionId(expr) === b.GlobalGetId
                    ? m.local.get(slot, b.i64)
                    : m.local.set(slot, b.getExpressionInfo(expr).value);
            }
        }
        new Replace(m).runFunction(fn);
    }
    return rewrites;
}
