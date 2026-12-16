import b from "assemblyscript/binaryen";
const raw = b;
export class BitInputs {
    memory;
    type;
    values = new Map();
    reads = new Set();
    bindings = new Map();
    order = [];
    constructor(memory, type = b.v128) {
        this.memory = memory;
        this.type = type;
    }
    get writesLocals() { return this.bindings.size !== 0; }
    read(expr) {
        if (b.getExpressionType(expr) !== this.type)
            return;
        const tee = b.getExpressionId(expr) === b.LocalSetId ? b.getExpressionInfo(expr) : undefined;
        if (tee && (!tee.isTee || this.bindings.has(tee.index)))
            return;
        const value = tee?.value ?? expr;
        const source = b.getExpressionId(value);
        let key;
        if (source === b.LocalGetId) {
            const index = b.getExpressionInfo(value).index;
            this.reads.add(index);
            key = this.bindings.get(index) ?? `v${index}`;
        }
        else if (source === b.LoadId && this.memory) {
            const load = b.getExpressionInfo(value);
            const bytes = this.type === b.v128 ? 16 : this.type === b.i64 ? 8 : 4;
            if (load.type !== this.type || load.bytes !== bytes || load.isAtomic ||
                b.getExpressionId(load.ptr) !== b.LocalGetId)
                return;
            const pointer = b.getExpressionInfo(load.ptr).index;
            if (this.bindings.has(pointer))
                return;
            this.reads.add(pointer);
            key = `p${pointer}+${load.offset >>> 0}`;
        }
        else
            return;
        if (tee) {
            if (this.reads.has(tee.index))
                return;
            this.bindings.set(tee.index, key);
        }
        if (!this.values.has(key))
            this.values.set(key, value);
        this.order.push({ key, value, write: tee?.index });
        return key;
    }
    capture(m, func) {
        const prefix = [];
        const values = new Map();
        for (const { key, value, write } of this.order) {
            const prior = values.get(key);
            if (write !== undefined) {
                prefix.push(m.local.set(write, prior ? m.copyExpression(prior) : value));
                if (!prior)
                    values.set(key, m.local.get(write, this.type));
            }
            else if (!prior) {
                if (b.getExpressionId(value) === b.LocalGetId) {
                    values.set(key, value);
                }
                else {
                    const slot = raw._BinaryenFunctionAddVar(func, this.type);
                    prefix.push(m.local.set(slot, value));
                    values.set(key, m.local.get(slot, this.type));
                }
            }
        }
        return { prefix, values };
    }
}
