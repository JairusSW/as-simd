import b from "assemblyscript/binaryen";
const raw = b;
export class VectorInputs {
    memory;
    values = new Map();
    reads = new Set();
    bindings = new Map();
    order = [];
    constructor(memory) {
        this.memory = memory;
    }
    get writesLocals() { return this.bindings.size !== 0; }
    read(expr) {
        const info = b.getExpressionInfo(expr);
        const tee = info.id === b.LocalSetId && info.type === b.v128 ? info : undefined;
        if (tee && (!tee.isTee || this.bindings.has(tee.index)))
            return;
        const value = tee?.value ?? expr;
        const source = b.getExpressionInfo(value);
        let key;
        if (source.id === b.LocalGetId && source.type === b.v128) {
            const index = source.index;
            this.reads.add(index);
            key = this.bindings.get(index) ?? `v${index}`;
        }
        else if (source.id === b.LoadId && this.memory) {
            const load = source;
            if (load.type !== b.v128 || load.bytes !== 16 || load.isAtomic ||
                b.getExpressionId(load.ptr) !== b.LocalGetId)
                return;
            key = `p${b.getExpressionInfo(load.ptr).index}+${load.offset >>> 0}`;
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
                    values.set(key, m.local.get(write, b.v128));
            }
            else if (!prior) {
                if (b.getExpressionId(value) === b.LocalGetId) {
                    values.set(key, value);
                }
                else {
                    const slot = raw._BinaryenFunctionAddVar(func, b.v128);
                    prefix.push(m.local.set(slot, value));
                    values.set(key, m.local.get(slot, b.v128));
                }
            }
        }
        return { prefix, values };
    }
}
