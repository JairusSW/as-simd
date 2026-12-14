type FloatLane = "f32" | "f64";
type FloatVector = { type: FloatLane; lanes: string[]; halves: [boolean, boolean]; arithmetic: boolean };
export type FloatMemoryMode = "store" | "direct" | "profile";

export const floatBinaryOperators: ReadonlyMap<string, string> = new Map([
  ["add", "+"], ["sub", "-"], ["mul", "*"], ["div", "/"],
]);
const operations = "add|sub|mul|div|min|max|abs|neg|sqrt|ceil|floor|trunc|nearest";
const wordMethod = new RegExp(`^(splat|${operations})<(f32|f64)>$`);
const standardCall = new RegExp(`\\bf(?:32x4|64x2)\\.(?:${operations})\\s*\\(`);
const genericCall = new RegExp(`\\bv128\\.(?:${operations})\\s*<\\s*f(?:32|64)\\s*>\\s*\\(`);

export function hasFloatArithmetic(source: string): boolean {
  return standardCall.test(source) || genericCall.test(source);
}

export function floatOperation(method: string) {
  const match = wordMethod.exec(method);
  if (!match) return;
  return { type: match[2] as FloatLane, name: match[1] };
}

/** Keep arithmetic lanes in scalar locals until a word consumer needs them. */
export class FloatWords {
  private readonly values = new Map<string, FloatVector>();
  private readonly unpacked = new Map<string, string[]>();
  private readonly loads = new Map<string, { step: number; ptr: string; offset: number }>();
  private pending: string | undefined;
  reusedArithmetic = false;

  constructor(private readonly steps: string[], private readonly prefix: string, private readonly privateScratch = false) {}

  get hasValues(): boolean { return this.values.size > 0; }

  memoryChainType(name: string, loads: ReadonlySet<string>): FloatLane | undefined {
    const value = this.values.get(name);
    if (!value?.arithmetic || !this.reusedArithmetic || loads.size !== 2 || this.unpacked.size !== loads.size) return;
    const { type } = value;
    // Both original loads feed the same precision, and intermediate
    // values never leave the floating-point expression.
    if ([...loads].every(load => this.unpacked.has(load + type)) &&
        [...this.values.values()].every(value => value.type === type && !value.halves[0])) return type;
    return undefined;
  }

  evaluate(type: FloatLane, operation: string, values: string[]): string {
    const operands = values.map(name => this.lanes(name, type));
    const operator = floatBinaryOperators.get(operation);
    return this.write(type, true, i => {
      const args = operands.map(lanes => lanes[i]);
      if (operator) return `${args[0]} ${operator} ${args[1]}`;
      if (operation === "neg") return `-${args[0]}`;
      return `${this.prefix}.FloatOps.${operation}Lane<${type}>(${args.join(", ")})`;
    });
  }

  write(type: FloatLane, arithmetic: boolean, lane: (i: number) => string): string {
    const name = "w" + this.steps.length;
    const lanes = this.declare(name, type, lane);
    this.values.set(name, { type, lanes, halves: [false, false], arithmetic });
    this.pending = name;
    return name;
  }

  load(ptr: string, offset: number, low: string, high: string): string {
    const name = "w" + this.steps.length;
    this.loads.set(name, { step: this.steps.length, ptr, offset });
    this.steps.push(`const ${name}lo = ${low}; const ${name}hi = ${high}; ${this.prefix}.remember(${name}hi);`);
    return name;
  }

  store(name: string, ptr: string, offset: number): string | undefined {
    const value = this.values.get(name);
    if (!value) return;
    const { type, lanes } = value;
    const stride = type === "f32" ? 4 : 8;
    // Check the final byte before changing memory, just as the original
    // high-word store does. Immediate offsets cannot wrap the address.
    return lanes.map((lane, i) => `store<${type}>(${ptr}, ${lane}, ${offset + stride * i});`).reverse().join("\n");
  }

  lanes(name: string, type: FloatLane): string[] {
    const value = this.values.get(name);
    if (value?.type === type) {
      this.reusedArithmetic ||= value.arithmetic;
      return value.lanes;
    }
    const key = name + type;
    const cached = this.unpacked.get(key);
    if (cached) return cached;
    const load = this.loads.get(name);
    if (load) {
      this.loads.delete(name);
      const stride = type === "f32" ? 4 : 8;
      const lanes = Array.from({ length: 16 / stride }, (_, i) => `${name}lane${i}`);
      // The consumer supplies the lane type, but the loads still run at
      // the source expression's position, before later arguments.
      this.steps[load.step] = lanes.map((lane, i) =>
        `const ${lane} = load<${type}>(${load.ptr}, ${load.offset + stride * i});`).join("\n");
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

  pack(name: string): void {
    this.loads.delete(name);
    this.half(name, 0);
    this.half(name, 1);
  }

  publish(): void {
    if (this.pending === undefined) return;
    if (!this.privateScratch) {
      this.half(this.pending, 1);
      this.steps.push(`${this.prefix}.remember(${this.pending}hi);`);
    }
    this.pending = undefined;
  }

  private declare(name: string, type: FloatLane, lane: (i: number) => string): string[] {
    return Array.from({ length: type === "f32" ? 4 : 2 }, (_, i) => {
      const local = `${name}lane${i}`;
      this.steps.push(`const ${local}: ${type} = ${lane(i)};`);
      return local;
    });
  }

  private half(name: string, index: 0 | 1): void {
    const value = this.values.get(name);
    if (!value || value.halves[index]) return;
    const { type, lanes } = value;
    const word = type === "f32"
      ? `${this.prefix}.packFloat32(${lanes[index * 2]}, ${lanes[index * 2 + 1]})`
      : `${this.prefix}.packFloat64(${lanes[index]})`;
    this.steps.push(`const ${name}${index ? "hi" : "lo"} = ${word};`);
    value.halves[index] = true;
  }
}
