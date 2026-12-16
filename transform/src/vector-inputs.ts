import b from "assemblyscript/binaryen";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

/** Track stable vector inputs and the order of any trapping loads or local
 * assignments. Rewriting arithmetic must preserve those effects. */
export class VectorInputs {
  readonly values = new Map<string, number>();
  private readonly reads = new Set<number>();
  private readonly bindings = new Map<number, string>();
  private readonly order: { key: string; value: number; write?: number }[] = [];

  constructor(private readonly memory: boolean) {}

  get writesLocals(): boolean { return this.bindings.size !== 0; }

  read(expr: number): string | undefined {
    const info = b.getExpressionInfo(expr);
    const tee = info.id === b.LocalSetId && info.type === b.v128 ? info as b.LocalSetInfo : undefined;
    if (tee && (!tee.isTee || this.bindings.has(tee.index))) return;
    const value = tee?.value ?? expr;
    const source = b.getExpressionInfo(value);
    let key: string;
    if (source.id === b.LocalGetId && source.type === b.v128) {
      const index = (source as b.LocalGetInfo).index;
      this.reads.add(index);
      key = this.bindings.get(index) ?? `v${index}`;
    } else if (source.id === b.LoadId && this.memory) {
      const load = source as b.LoadInfo;
      if (load.type !== b.v128 || load.bytes !== 16 || load.isAtomic ||
          b.getExpressionId(load.ptr) !== b.LocalGetId) return;
      key = `p${(b.getExpressionInfo(load.ptr) as b.LocalGetInfo).index}+${load.offset >>> 0}`;
    } else return;
    if (tee) {
      if (this.reads.has(tee.index)) return;
      this.bindings.set(tee.index, key);
    }
    if (!this.values.has(key)) this.values.set(key, value);
    this.order.push({ key, value, write: tee?.index });
    return key;
  }

  capture(m: b.Module, func: number) {
    const prefix: number[] = [];
    const values = new Map<string, number>();
    for (const { key, value, write } of this.order) {
      const prior = values.get(key);
      if (write !== undefined) {
        prefix.push(m.local.set(write, prior ? m.copyExpression(prior) : value));
        if (!prior) values.set(key, m.local.get(write, b.v128));
      } else if (!prior) {
        if (b.getExpressionId(value) === b.LocalGetId) {
          values.set(key, value);
        } else {
          const slot = raw._BinaryenFunctionAddVar(func, b.v128);
          prefix.push(m.local.set(slot, value));
          values.set(key, m.local.get(slot, b.v128));
        }
      }
    }
    return { prefix, values };
  }
}
