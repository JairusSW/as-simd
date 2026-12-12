const binaryOperators = new Map([
    ["add", "+"], ["sub", "-"], ["mul", "*"], ["div", "/"],
]);
export function floatOperation(method) {
    const match = /^(splat|add|sub|mul|div)<(f32|f64)>$/.exec(method);
    if (!match)
        return;
    return { type: match[2], operator: binaryOperators.get(match[1]) };
}
export class FloatWords {
    steps;
    prefix;
    values = new Map();
    unpacked = new Map();
    pending;
    reusedArithmetic = false;
    constructor(steps, prefix) {
        this.steps = steps;
        this.prefix = prefix;
    }
    get hasValues() { return this.values.size > 0; }
    write(type, arithmetic, lane) {
        const name = "w" + this.steps.length;
        const lanes = this.declare(name, type, lane);
        this.values.set(name, { type, lanes, halves: [false, false], arithmetic });
        this.pending = name;
        return name;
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
        this.pack(name);
        const lanes = this.declare(key, type, i => type === "f64"
            ? `${this.prefix}.float64(${name}${i ? "hi" : "lo"})`
            : `${this.prefix}.float32(${name}${i >= 2 ? "hi" : "lo"}, ${i % 2 * 32})`);
        this.unpacked.set(key, lanes);
        return lanes;
    }
    pack(name) {
        this.half(name, 0);
        this.half(name, 1);
    }
    publish() {
        if (this.pending === undefined)
            return;
        this.half(this.pending, 1);
        this.steps.push(`${this.prefix}.remember(${this.pending}hi);`);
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
