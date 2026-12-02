import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export class FieldAccessors {
    reads = new Map();
    writes = new Map();
}
class FunctionUses {
    locals = new Map();
    stackReads = 0;
    stackWrites = 0;
    calls = 0;
}
const stackPointer = "~lib/memory/__stack_pointer";
function countReads(expr, uses) {
    if (!expr)
        return true;
    let info;
    try {
        info = b.getExpressionInfo(expr);
    }
    catch {
        return false;
    }
    const scan = (child) => countReads(child, uses);
    switch (info.id) {
        case b.LocalGetId: {
            const { index } = info;
            uses.locals.set(index, (uses.locals.get(index) ?? 0) + 1);
            return true;
        }
        case b.BlockId:
            return info.children.every(scan);
        case b.LoopId:
            return scan(info.body);
        case b.IfId: {
            const n = info;
            return scan(n.condition) && scan(n.ifTrue) && scan(n.ifFalse);
        }
        case b.BreakId: {
            const n = info;
            return scan(n.condition) && scan(n.value);
        }
        case b.BinaryId: {
            const n = info;
            return scan(n.left) && scan(n.right);
        }
        case b.StoreId: {
            const n = info;
            return scan(n.ptr) && scan(n.value);
        }
        case b.CallId:
            uses.calls++;
            return info.operands.every(scan);
        case b.LoadId:
            return scan(info.ptr);
        case b.GlobalSetId: {
            const set = info;
            if (set.name === stackPointer)
                uses.stackWrites++;
            return scan(set.value);
        }
        case b.LocalSetId:
        case b.UnaryId:
        case b.ReturnId:
        case b.DropId:
            return scan(info.value);
        case b.GlobalGetId:
            if (info.name === stackPointer)
                uses.stackReads++;
            return true;
        case b.ConstId:
        case b.NopId:
        case b.UnreachableId:
        case b.MemorySizeId:
            return true;
        default:
            return false;
    }
}
export class FieldCopies extends ExpressionRewriter {
    accessors;
    uses = new Map();
    constructor(m, accessors) {
        super(m);
        this.accessors = accessors;
    }
    functionUses() {
        let uses = this.uses.get(this.currentFunction);
        if (!uses) {
            uses = new FunctionUses();
            if (!countReads(b.getFunctionInfo(this.currentFunction).body, uses))
                uses.locals.clear();
            this.uses.set(this.currentFunction, uses);
        }
        return uses;
    }
    emptyRoot(save) {
        const uses = this.functionUses();
        if (uses.calls !== 3 ||
            uses.stackWrites !== 2 ||
            uses.stackReads !== 4 ||
            save.offset !== 0)
            return false;
        const body = b.getExpressionInfo(b.getFunctionInfo(this.currentFunction).body);
        if (body.id !== b.BlockId || body.children.length < 4)
            return false;
        const setup = b.getExpressionInfo(body.children[0]);
        const init = b.getExpressionInfo(body.children[1]);
        if (setup.id !== b.BlockId ||
            setup.children.length !== 2 ||
            init.id !== b.StoreId ||
            init.bytes !== 4 ||
            init.offset !== 0 ||
            init.isAtomic)
            return false;
        const adjusts = (expr, op) => {
            const set = b.getExpressionInfo(expr);
            if (set.id !== b.GlobalSetId || set.name !== stackPointer)
                return false;
            const step = b.getExpressionInfo(set.value);
            if (step.id !== b.BinaryId || step.op !== op)
                return false;
            const sp = b.getExpressionInfo(step.left);
            const delta = b.getExpressionInfo(step.right);
            return (sp.id === b.GlobalGetId &&
                sp.name === stackPointer &&
                delta.id === b.ConstId &&
                delta.value === 4);
        };
        if (!adjusts(setup.children[0], b.SubInt32) ||
            !adjusts(body.children[body.children.length - 1], b.AddInt32))
            return false;
        const check = b.getExpressionInfo(setup.children[1]);
        const ptr = b.getExpressionInfo(init.ptr);
        const zero = b.getExpressionInfo(init.value);
        return (check.id === b.CallId &&
            check.target === "~stack_check" &&
            ptr.id === b.GlobalGetId &&
            ptr.name === stackPointer &&
            zero.id === b.ConstId &&
            zero.value === 0);
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) !== b.CallId)
            return expr;
        const dst = b.getExpressionInfo(expr);
        const write = this.accessors.writes.get(dst.target);
        if (write === undefined || dst.operands.length !== 2 || dst.isReturn)
            return expr;
        const arg = dst.operands[1];
        let source = arg;
        let root;
        if (b.getExpressionId(arg) === b.BlockId) {
            const children = b.getExpressionInfo(arg).children;
            if (children.length !== 3)
                return expr;
            const temp = b.getExpressionInfo(children[0]);
            const save = b.getExpressionInfo(children[1]);
            const value = b.getExpressionInfo(children[2]);
            if (temp.id !== b.LocalSetId ||
                temp.isTee ||
                save.id !== b.StoreId ||
                save.isAtomic ||
                save.bytes !== 4 ||
                value.id !== b.LocalGetId ||
                value.index !== temp.index)
                return expr;
            const stack = b.getExpressionInfo(save.ptr);
            const saved = b.getExpressionInfo(save.value);
            if (stack.id !== b.GlobalGetId ||
                stack.name !== stackPointer ||
                saved.id !== b.LocalGetId ||
                saved.index !== temp.index ||
                this.functionUses().locals.get(temp.index) !== 2)
                return expr;
            root = save;
            source = temp.value;
        }
        if (b.getExpressionId(source) !== b.CallId)
            return expr;
        const src = b.getExpressionInfo(source);
        const read = this.accessors.reads.get(src.target);
        if (read === undefined ||
            src.operands.length !== 1 ||
            src.isReturn ||
            read > 0xfffffff7 ||
            write > 0xfffffff7)
            return expr;
        const m = this.module;
        const raw = b;
        const local = (type) => raw._BinaryenFunctionAddVar(this.currentFunction, type);
        const d = local(b.i32), s = local(b.i32), lo = local(b.i64), hi = local(b.i64);
        const ptr = (index) => m.local.get(index, b.i32);
        const steps = [
            m.local.set(d, dst.operands[0]),
            m.local.set(s, src.operands[0]),
            m.local.set(lo, m.i64.load(read, 1, ptr(s))),
            m.local.set(hi, m.i64.load(read + 8, 1, ptr(s))),
        ];
        if (root &&
            (process.env["AS_SIMD_FIELD_COPIES"] === "clear" || !this.emptyRoot(root)))
            steps.push(m.i32.store(root.offset, root.align, root.ptr, m.i32.const(0)));
        steps.push(m.i64.store(write + 8, 1, ptr(d), m.local.get(hi, b.i64)), m.i64.store(write, 1, ptr(d), m.local.get(lo, b.i64)));
        return m.block(null, steps);
    }
}
