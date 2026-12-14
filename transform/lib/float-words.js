export const floatBinaryOperators = new Map([
    ["add", "+"], ["sub", "-"], ["mul", "*"], ["div", "/"],
]);
const operations = "add|sub|mul|div|min|max|abs|neg|sqrt|ceil|floor|trunc|nearest";
const wordMethod = new RegExp(`^(splat|${operations})<(f32|f64)>$`);
const standardCall = new RegExp(`\\bf(?:32x4|64x2)\\.(?:${operations})\\s*\\(`);
const genericCall = new RegExp(`\\bv128\\.(?:${operations})\\s*<\\s*f(?:32|64)\\s*>\\s*\\(`);
export function hasFloatArithmetic(source) {
    return standardCall.test(source) || genericCall.test(source);
}
export function floatOperation(method) {
    const match = wordMethod.exec(method);
    if (!match)
        return;
    return { type: match[2], name: match[1] };
}
export class FloatWords {
    steps;
    prefix;
    privateScratch;
    values = new Map();
    unpacked = new Map();
    loads = new Map();
    pending;
    reusedArithmetic = false;
    constructor(steps, prefix, privateScratch = false) {
        this.steps = steps;
        this.prefix = prefix;
        this.privateScratch = privateScratch;
    }
    get hasValues() { return this.values.size > 0; }
    memoryChainType(name, loads) {
        const value = this.values.get(name);
        if (!value?.arithmetic || !this.reusedArithmetic || loads.size !== 2 || this.unpacked.size !== loads.size)
            return;
        const { type } = value;
        if ([...loads].every(load => this.unpacked.has(load + type)) &&
            [...this.values.values()].every(value => value.type === type && !value.halves[0]))
            return type;
        return undefined;
    }
    evaluate(type, operation, values) {
        const operands = values.map(name => this.lanes(name, type));
        const operator = floatBinaryOperators.get(operation);
        return this.write(type, true, i => {
            const args = operands.map(lanes => lanes[i]);
            if (operator)
                return `${args[0]} ${operator} ${args[1]}`;
            if (operation === "neg")
                return `-${args[0]}`;
            return `${this.prefix}.FloatOps.${operation}Lane<${type}>(${args.join(", ")})`;
        });
    }
    write(type, arithmetic, lane) {
        const name = "w" + this.steps.length;
        const lanes = this.declare(name, type, lane);
        this.values.set(name, { type, lanes, halves: [false, false], arithmetic });
        this.pending = name;
        return name;
    }
    load(ptr, offset, low, high) {
        const name = "w" + this.steps.length;
        this.loads.set(name, { step: this.steps.length, ptr, offset });
        this.steps.push(`const ${name}lo = ${low}; const ${name}hi = ${high}; ${this.prefix}.remember(${name}hi);`);
        return name;
    }
    store(name, ptr, offset) {
        const value = this.values.get(name);
        if (!value)
            return;
        const { type, lanes } = value;
        const stride = type === "f32" ? 4 : 8;
        return lanes.map((lane, i) => `store<${type}>(${ptr}, ${lane}, ${offset + stride * i});`).reverse().join("\n");
    }
    lanes(name, type) {
        const value = this.values.get(name);
        if (value?.type === type) {
            this.reusedArithmetic ||= value.arithmetic;
            return value.lanes;
        }
        const key = name + type;
        const cached = this.unpacked.get(key);
        if (cached)
            return cached;
        const load = this.loads.get(name);
        if (load) {
            this.loads.delete(name);
            const stride = type === "f32" ? 4 : 8;
            const lanes = Array.from({ length: 16 / stride }, (_, i) => `${name}lane${i}`);
            this.steps[load.step] = lanes.map((lane, i) => `const ${lane} = load<${type}>(${load.ptr}, ${load.offset + stride * i});`).join("\n");
            this.values.set(name, { type, lanes, halves: [false, false], arithmetic: false });
            return lanes;
        }
        this.pack(name);
        const lanes = this.declare(key, type, i => type === "f64"
            ? `${this.prefix}.float64(${name}${i ? "hi" : "lo"})`
            : `${this.prefix}.float32(${name}${i >= 2 ? "hi" : "lo"}, ${i % 2 * 32})`);
        this.unpacked.set(key, lanes);
        return lanes;
    }
    pack(name) {
        this.loads.delete(name);
        this.half(name, 0);
        this.half(name, 1);
    }
    publish() {
        if (this.pending === undefined)
            return;
        if (!this.privateScratch) {
            this.half(this.pending, 1);
            this.steps.push(`${this.prefix}.remember(${this.pending}hi);`);
        }
        this.pending = undefined;
    }
    declare(name, type, lane) {
        return Array.from({ length: type === "f32" ? 4 : 2 }, (_, i) => {
            const local = `${name}lane${i}`;
            this.steps.push(`const ${local}: ${type} = ${lane(i)};`);
            return local;
        });
    }
    half(name, index) {
        const value = this.values.get(name);
        if (!value || value.halves[index])
            return;
        const { type, lanes } = value;
        const word = type === "f32"
            ? `${this.prefix}.packFloat32(${lanes[index * 2]}, ${lanes[index * 2 + 1]})`
            : `${this.prefix}.packFloat64(${lanes[index]})`;
        this.steps.push(`const ${name}${index ? "hi" : "lo"} = ${word};`);
        value.halves[index] = true;
    }
}
