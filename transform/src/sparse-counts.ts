import binaryen from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { integerConstantValue, optimizeSwarExpressions } from "./swar.js";

const info = binaryen.getExpressionInfo;
const signs = 0x8080808080808080n;

function maskedWord(node: binaryen.UnaryInfo): number | undefined {
  if (node.op !== binaryen.WrapInt64) return;
  const shift = info(node.value) as binaryen.BinaryInfo;
  if (shift.id !== binaryen.BinaryId || shift.op !== binaryen.ShrUInt64 || integerConstantValue(shift.right, 64) !== 56n) return;
  const product = info(shift.left) as binaryen.BinaryInfo;
  if (product.id !== binaryen.BinaryId || product.op !== binaryen.MulInt64 || integerConstantValue(product.right, 64) !== 0x0002040810204081n) return;
  const mask = info(product.left) as binaryen.BinaryInfo;
  if (mask.id === binaryen.BinaryId && mask.op === binaryen.AndInt64 && integerConstantValue(mask.right, 64) === signs) return product.left;
  return undefined;
}

// Dense bit j maps to bit 7-floor(j/8) in byte j%8 of the sparse word.
export class SparseCounts extends ExpressionRewriter {
  replacements = 0;
  readonly changedFunctions = new Set<number>();
  private words = 0;
  private readonly expandBlocks = process.env["AS_SIMD_SPARSE_BLOCKS"] !== "0";

  protected rewrite(expr: number): number {
    const node = info(expr) as binaryen.UnaryInfo & binaryen.BinaryInfo;
    if (node.id !== binaryen.UnaryId || node.op !== binaryen.PopcntInt32) return expr;
    this.words = 0;
    const sparse = this.expand(node.value, 0, 0);
    if (!sparse || this.words < 2) return expr;
    this.replacements++;
    this.changedFunctions.add(this.currentFunction);
    return this.module.i32.wrap(this.module.i64.popcnt(sparse));
  }

  private expand(expr: number, offset: number, depth: number): number | undefined {
    if (depth > 32) return;
    const node = info(expr) as binaryen.UnaryInfo & binaryen.BinaryInfo;
    const i64 = this.module.i64;
    if (node.id === binaryen.UnaryId) {
      const word = maskedWord(node);
      if (!word) return;
      this.words++;
      return offset ? i64.shr_u(word, i64.const(offset / 8)) : word;
    }
    if (node.id === binaryen.ConstId) {
      const dense = BigInt.asUintN(32, integerConstantValue(expr, 32)! << BigInt(offset));
      let sparse = 0n;
      for (let j = 0; j < 32; j++) {
        if (dense & (1n << BigInt(j))) sparse |= 1n << BigInt((j % 8) * 8 + 7 - (j >>> 3));
      }
      return i64.const(BigInt.asIntN(64, sparse));
    }
    if (this.expandBlocks && node.id === binaryen.BlockId) {
      const block = info(expr) as binaryen.BlockInfo;
      // No branch can target an unnamed block. Keep every preceding
      // statement in order and change only the type of its final value.
      if (block.name || !block.children.length) return;
      const children = block.children.slice();
      const last = children.length - 1;
      const sparse = this.expand(children[last], offset, depth + 1);
      if (!sparse) return;
      children[last] = sparse;
      return this.module.block(null, children, binaryen.i64);
    }
    if (node.id !== binaryen.BinaryId) return;
    if (node.op === binaryen.ShlInt32) {
      const shift = integerConstantValue(node.right, 32);
      if (shift === null || shift % 8n || Number(shift) + offset > 24) return;
      return this.expand(node.left, offset + Number(shift), depth + 1);
    }
    const combine = node.op === binaryen.OrInt32 ? i64.or :
      node.op === binaryen.XorInt32 ? i64.xor : node.op === binaryen.AndInt32 ? i64.and : null;
    if (!combine) return;
    const left = this.expand(node.left, offset, depth + 1);
    const right = this.expand(node.right, offset, depth + 1);
    if (left && right) return combine(left, right);
    return undefined;
  }
}

class GatherSites extends ExpressionRewriter {
  readonly counts = new Set<number>();
  readonly gathers = new Map<number, number>();

  protected rewrite(expr: number): number {
    const node = info(expr) as binaryen.BinaryInfo;
    if (node.id === binaryen.UnaryId && node.op === binaryen.PopcntInt32)
      this.counts.add(this.currentFunction);
    if (node.id === binaryen.BinaryId && node.op === binaryen.MulInt64 &&
        integerConstantValue(node.right, 64) === 0x0002040810204081n)
      this.gathers.set(this.currentFunction, (this.gathers.get(this.currentFunction) ?? 0) + 1);
    return expr;
  }
}

export function optimizeSparseFunctions(module: binaryen.Module): number {
  const sites = new GatherSites(module);
  sites.run();
  let name = "as-simd.sparse-count-probe";
  while (module.getFunction(name)) name += ".";
  const counts = new SparseCounts(module);
  for (const fn of sites.counts) {
    if ((sites.gathers.get(fn) ?? 0) < 2) continue;
    const data = binaryen.getFunctionInfo(fn);
    const probe = module.addFunction(name, data.params, data.results, data.vars,
      module.copyExpression(data.body));
    let matched: boolean;
    try {
      module.optimizeFunction(probe);
      const trial = new SparseCounts(module);
      trial.runFunction(probe);
      matched = trial.replacements > 0;
    } finally {
      module.removeFunction(name);
    }
    if (!matched) continue;
    module.optimizeFunction(fn);
    counts.runFunction(fn);
  }
  // Forward the locals holding expanded comparison flags before cancelling
  // the shift and multiply that broadcast each byte sign to a full mask.
  for (const fn of counts.changedFunctions) module.optimizeFunction(fn);
  if (counts.replacements) optimizeSwarExpressions(module, counts.changedFunctions);
  return counts.replacements;
}
