import binaryen from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { simdTarget } from "./target.js";
import { inlineCtz } from "./word-ctz.js";
import { isWordLogic, synthesizeTernaryLogic } from "./ternary-logic.js";

type ExpressionRef = binaryen.ExpressionRef;
type Module = binaryen.Module;

export interface SwarOptimizationStats {
  expressions: number;
  rewrites: number;
}

type Width = 32 | 64;
type BinaryOp = number;
export type Ctz32Schedule = "all" | "halfword";

interface MaskedValue {
  value: ExpressionRef;
  mask: ExpressionRef;
  complemented: boolean;
}

interface LaneBroadcast {
  highBits: ExpressionRef;
  highMask: bigint;
  shift: number;
  complemented: boolean;
}

interface LaneNonzeroDetector {
  source: ExpressionRef;
  highMask: bigint;
  shift: number;
}

const raw = binaryen as unknown as {
  _BinaryenBinary(
    module: number,
    op: BinaryOp,
    left: ExpressionRef,
    right: ExpressionRef,
  ): ExpressionRef;
};

class SwarRewriter extends ExpressionRewriter {
  rewrites = 0;
  private readonly wordPopcount = process.env["AS_SIMD_WORD_POPCOUNT"] !== "0";
  private readonly flagCounts = process.env["AS_SIMD_FLAG_COUNTS"] !== "0";
  private readonly factorProducts = process.env["AS_SIMD_FACTOR_INTEGER_PRODUCTS"] === "1";
  private readonly ternaryLogic = process.env["AS_SIMD_WORD_TERNARY_LOGIC"] === "1";
  private readonly fourInputs = process.env["AS_SIMD_FOUR_INPUT_LOGIC"] === "1";
  private readonly ternaryMemory = this.ternaryLogic && this.module.hasMemory() &&
    !(this.module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory | binaryen.Features.SharedEverything)) &&
    !this.module.getMemoryInfo().shared;
  private readonly booleanZeroMasks =
    (process.env["AS_SIMD_SWAR_BOOLEAN_ZERO"] ??
      (simdTarget() === "arm64" || simdTarget() === "x64" ? "1" : "0")) === "1";

  constructor(module: Module, private readonly inlineCtz32: Ctz32Schedule | undefined, private readonly inlineCtz64: boolean) {
    super(module);
  }

  protected visit(expr: ExpressionRef): ExpressionRef {
    if (this.ternaryLogic && expr && isWordLogic(expr)) {
      const fused = synthesizeTernaryLogic(this.module, this.currentFunction, expr, this.ternaryMemory, 0, this.fourInputs);
      if (fused !== expr) return super.visit(this.changed(fused));
    }
    return super.visit(expr);
  }

  protected rewrite(expr: ExpressionRef): ExpressionRef {
    const nodeInfo = info(expr);
    if (nodeInfo.id === binaryen.UnaryId) {
      const node = nodeInfo as binaryen.UnaryInfo;
      if ((node.op === binaryen.CtzInt32 && this.inlineCount32(node.value)) ||
          (node.op === binaryen.CtzInt64 && this.inlineCtz64)) {
        this.rewrites++;
        return inlineCtz(this.module, this.currentFunction, node.value, node.op === binaryen.CtzInt32 ? 32 : 64);
      }
      if (node.op === binaryen.PopcntInt32)
        return this.countPackedSigns(node.value) || expr;
      const width =
        node.op === binaryen.EqZInt32
          ? 32
          : node.op === binaryen.EqZInt64
            ? 64
            : null;
      return width
        ? (this.booleanZeroMasks && this.fuseBooleanZeroMasks(node.value, width, eqOp(width))) ||
          this.fuseZeroLaneReduction(node.value, width) || expr
        : expr;
    }
    if (nodeInfo.id !== binaryen.BinaryId) return expr;

    const op = binary(expr).op;
    const width = widthOf(op);
    if (!width) return expr;

    return (
      (this.wordPopcount && op === shrUOp(width) && this.softwarePopcount(expr, width)) ||
      (this.flagCounts && this.sumLaneFlags(expr, op, width)) ||
      (this.factorProducts && this.factorScaledSum(expr, op, width)) ||
      this.fuseZeroLaneComparison(expr, op, width) ||
      this.fuseExpandedLaneReduction(expr, op, width) ||
      this.fuseExpandedLaneMask(expr, op, width) ||
      this.mergeConstantMasks(expr, op, width) ||
      this.factorCommonMask(expr, op, width) ||
      this.fuseShiftMasks(expr, op, width) ||
      this.fuseBitselect(expr, op, width) ||
      expr
    );
  }

  private inlineCount32(value: ExpressionRef): boolean {
    if (this.inlineCtz32 !== "halfword") return this.inlineCtz32 === "all";
    const node = info(value) as binaryen.LocalSetInfo;
    const mask = (node.id === binaryen.LocalSetId && node.isTee ? info(node.value) : node) as binaryen.UnaryInfo;
    return mask.id === binaryen.UnaryId && mask.op === binaryen.BitmaskVecI16x8;
  }

  /** Recognize the parallel 2-, 4- and 8-bit sums, followed by a horizontal
   * byte sum. Keep intermediate assignments for reads outside the expression. */
  private softwarePopcount(expr: ExpressionRef, width: Width): ExpressionRef | null {
    const final = binary(expr);
    if (integerConstantValue(final.right, width) !== BigInt(width - 8)) return null;
    const full = (1n << BigInt(width)) - 1n;
    const product = valueAndConstantOp(final.left, width, mulOp(width));
    if (!product || product.constant !== full / 255n) return null;
    const untee = (e: number) => {
      const n = info(e) as binaryen.LocalSetInfo;
      return n.id === binaryen.LocalSetId && n.isTee ? n.value : e;
    };
    const masked = (e: number, divisor: bigint) => {
      const pair = valueAndConstantOp(e, width, andOp(width));
      return pair?.constant === full / divisor ? pair.value : 0;
    };
    const shiftedCopy = (e: number, original: number, distance: number) => {
      const n = info(e) as binaryen.BinaryInfo;
      if (n.id !== binaryen.BinaryId || n.op !== shrUOp(width) ||
          integerConstantValue(n.right, width) !== BigInt(distance)) return false;
      const source = info(original) as binaryen.LocalSetInfo;
      const read = info(n.left) as binaryen.LocalGetInfo;
      return (source.id === binaryen.LocalGetId || (source.id === binaryen.LocalSetId && source.isTee)) &&
        read.id === binaryen.LocalGetId && read.index === source.index;
    };
    const stage = (e: number, op: number) => {
      const n = info(untee(e)) as binaryen.BinaryInfo;
      return n.id === binaryen.BinaryId && n.op === op ? n : null;
    };
    const bytes = masked(untee(product.value), 17n);
    const nibbles = bytes && stage(bytes, addOp(width));
    if (!nibbles || !shiftedCopy(nibbles.right, nibbles.left, 4)) return null;
    const halves = stage(nibbles.left, addOp(width));
    if (!halves) return null;
    const pairs = masked(halves.left, 5n);
    const shifted = masked(halves.right, 5n);
    if (!pairs || !shifted || !shiftedCopy(shifted, pairs, 2)) return null;
    const difference = stage(pairs, subOp(width));
    const odd = difference && masked(difference.right, 3n);
    if (!difference || !odd || !shiftedCopy(odd, difference.left, 1)) return null;

    const m = this.module;
    const type = width === 32 ? binaryen.i32 : binaryen.i64;
    const api = binaryen as unknown as {
      _BinaryenFunctionAddVar(f: number, type: number): number;
      _BinaryenBinarySetLeft(e: number, value: number): void;
    };
    const saved = api._BinaryenFunctionAddVar(this.currentFunction, type);
    api._BinaryenBinarySetLeft(untee(pairs), m.local.tee(saved, difference.left, type));
    const value = m.local.get(saved, type);
    return this.changed(m.block(null, [
      m.drop(product.value), width === 32 ? m.i32.popcnt(value) : m.i64.popcnt(value),
    ], type));
  }

  private sumLaneFlags(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    if (op !== shrUOp(width)) return null;
    const shift = binary(expr);
    const product = valueAndConstantOp(shift.left, width, mulOp(width));
    if (!product) return null;
    const top = integerConstantValue(shift.right, width);
    if (top === null) return null;
    const lane = BigInt(width) - top;
    if (lane !== 8n && lane !== 16n && !(lane === 32n && width === 64))
      return null;
    const ones = ((1n << BigInt(width)) - 1n) / ((1n << lane) - 1n);
    if (product.constant !== ones) return null;
    const flags = valueAndConstant(product.value, width);
    if (!flags || (flags.constant & ~ones) !== 0n) return null;

    // Each digit is zero or one. Multiplying by repeated ones sums every
    // digit in the top lane, and even eight flags cannot carry out of a byte.
    let bits = product.value;
    const source = info(flags.value) as binaryen.BinaryInfo;
    if (
      source.id === binaryen.BinaryId &&
      (source.op === shrUOp(width) || source.op === shlOp(width))
    ) {
      const amount = integerConstantValue(source.right, width);
      if (amount !== null) {
        const n = amount % BigInt(width);
        const mask =
          source.op === shrUOp(width)
            ? flags.constant << n
            : flags.constant >> n;
        bits = makeBinary(
          this.module,
          andOp(width),
          source.left,
          integerConstant(this.module, width, mask),
        );
      }
    }
    if (
      source.id === binaryen.BinaryId &&
      [andOp(width), orOp(width), xorOp(width)].includes(source.op)
    ) {
      bits = this.alignFlagTests(source, flags.constant, width) || bits;
    }
    return this.changed(
      width === 32
        ? this.module.i32.popcnt(bits)
        : this.module.i64.popcnt(bits),
    );
  }

  private alignFlagTests(
    source: binaryen.BinaryInfo,
    mask: bigint,
    width: Width,
  ): ExpressionRef | null {
    const shifted = (expr: ExpressionRef) => {
      const inverted = isComplement(expr, width);
      const shift = info(
        inverted ? complementValue(expr) : expr,
      ) as binaryen.BinaryInfo;
      if (shift.id !== binaryen.BinaryId || shift.op !== shrUOp(width))
        return null;
      const amount = integerConstantValue(shift.right, width);
      return amount === null
        ? null
        : { value: shift.left, n: amount % BigInt(width), inverted };
    };
    const left = shifted(source.left);
    const right = shifted(source.right);
    if (!left || !right) return null;
    const n = left.n > right.n ? left.n : right.n;
    const alignedMask = mask << n;
    // Every selected bit must survive relocation, including complemented zeros.
    if (alignedMask >> BigInt(width) !== 0n) return null;
    const align = (operand: typeof left) => {
      let value = operand.value;
      if (n !== operand.n)
        value = makeBinary(
          this.module,
          shlOp(width),
          value,
          integerConstant(this.module, width, n - operand.n),
        );
      if (operand.inverted)
        value = makeBinary(
          this.module,
          xorOp(width),
          value,
          integerConstant(this.module, width, -1n),
        );
      return value;
    };
    const tests = makeBinary(this.module, source.op, align(left), align(right));
    return makeBinary(
      this.module,
      andOp(width),
      tests,
      integerConstant(this.module, width, alignedMask),
    );
  }

  // Packing the sign of each byte into a contiguous byte is a permutation.
  // Popcount can consume those same bits in their original positions.
  private countPackedSigns(value: ExpressionRef): ExpressionRef | null {
    const maskedWord = (x: ExpressionRef): ExpressionRef | null => {
      const wrap = info(x) as binaryen.UnaryInfo;
      if (wrap.id !== binaryen.UnaryId || wrap.op !== binaryen.WrapInt64)
        return null;
      const shift = info(wrap.value) as binaryen.BinaryInfo;
      if (
        shift.id !== binaryen.BinaryId ||
        shift.op !== binaryen.ShrUInt64 ||
        integerConstantValue(shift.right, 64) !== 56n
      )
        return null;
      const product = valueAndConstantOp(shift.left, 64, binaryen.MulInt64);
      if (product?.constant !== 0x0002040810204081n) return null;
      const masked = valueAndConstant(product.value, 64);
      return masked?.constant === 0x8080808080808080n ? product.value : null;
    };
    const count = (word: ExpressionRef) =>
      this.module.i32.wrap(this.module.i64.popcnt(word));
    const single = maskedWord(value);
    if (single) return this.changed(count(single));
    const union = info(value) as binaryen.BinaryInfo;
    if (union.id !== binaryen.BinaryId || union.op !== binaryen.OrInt32)
      return null;
    const upper = info(union.right) as binaryen.BinaryInfo;
    if (
      upper.id !== binaryen.BinaryId ||
      upper.op !== binaryen.ShlInt32 ||
      integerConstantValue(upper.right, 32) !== 8n
    )
      return null;
    const low = maskedWord(union.left),
      high = maskedWord(upper.left);
    return low && high
      ? this.changed(this.module.i32.add(count(low), count(high)))
      : null;
  }

  private fuseZeroLaneComparison(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    if (op !== eqOp(width)) return null;
    const pair = valueAndConstantOp(expr, width, op);
    return pair?.constant === 0n
      ? this.fuseZeroLaneReduction(pair.value, width)
      : null;
  }

  /** Each input to a Boolean OR reduction may use a cheaper zero detector.
   * The borrow can mark extra lanes, so it cannot replace a published mask. */
  private fuseBooleanZeroMasks(
    expr: ExpressionRef,
    width: Width,
    compare: BinaryOp,
  ): ExpressionRef | null {
    const replace = (value: ExpressionRef, depth: number, maskAbove?: bigint): ExpressionRef => {
      if (depth === 0 || info(value).id !== binaryen.BinaryId) return value;
      const op = binary(value);
      if (op.op === orOp(width)) {
        const left = replace(op.left, depth - 1, maskAbove);
        const right = replace(op.right, depth - 1, maskAbove);
        return left === op.left && right === op.right ? value :
          makeBinary(this.module, op.op, left, right);
      }
      const mask = valueAndConstant(value, width);
      if (mask && info(mask.value).id === binaryen.BinaryId &&
          binary(mask.value).op === orOp(width)) {
        // Common-mask factoring can hoist every lane mask outside the OR.
        const retained = maskAbove === undefined ? mask.constant : maskAbove & mask.constant;
        const reduced = replace(mask.value, depth - 1, retained);
        return reduced === mask.value ? value : makeBinary(this.module, andOp(width), reduced,
          integerConstant(this.module, width, mask.constant));
      }
      if (maskAbove !== undefined && isComplement(value, width)) {
        const detector = laneNonzeroBits(complementValue(value), width, maskAbove);
        return detector ? makeHasZero(this.module, detector.source, detector.highMask,
          detector.shift, width) ?? value : value;
      }
      const inverted = valueAndConstantOp(value, width, xorOp(width));
      const detector = mask && isComplement(mask.value, width)
        ? laneNonzeroBits(complementValue(mask.value), width, mask.constant)
        : inverted ? laneNonzeroDetector(inverted.value, width) : null;
      if (!detector || (inverted && detector.highMask !== inverted.constant) ||
          (maskAbove !== undefined && (detector.highMask & maskAbove) !== detector.highMask)) return value;
      return makeHasZero(this.module, detector.source, detector.highMask, detector.shift, width) ?? value;
    };
    const reduced = replace(expr, 8);
    return reduced === expr ? null : this.changed(makeBinary(
      this.module, compare, reduced, integerConstant(this.module, width, 0n),
    ));
  }

  /** Eliminate the has-zero-lane reduction around a full-lane comparison mask. */
  private fuseZeroLaneReduction(
    expr: ExpressionRef,
    width: Width,
  ): ExpressionRef | null {
    const outer = valueAndConstant(expr, width);
    if (
      !outer ||
      info(outer.value).id !== binaryen.BinaryId ||
      binary(outer.value).op !== andOp(width)
    )
      return null;
    const { left, right } = binary(outer.value);
    for (const [difference, inverse] of [
      [left, right],
      [right, left],
    ] as const) {
      if (
        info(difference).id !== binaryen.BinaryId ||
        binary(difference).op !== subOp(width) ||
        !isComplement(inverse, width)
      )
        continue;
      const differenceNode = binary(difference);
      const ones = integerConstantValue(differenceNode.right, width);
      if (
        ones === null ||
        !sameValueReference(differenceNode.left, complementValue(inverse))
      )
        continue;
      const broadcast = laneBroadcast(differenceNode.left, width);
      if (
        !broadcast ||
        outer.constant !== broadcast.highMask ||
        ones !== broadcast.highMask >> BigInt(broadcast.shift)
      )
        continue;
      const target = broadcast.complemented ? 0n : broadcast.highMask;
      if (target === 0n) {
        const source = laneNonzeroSource(broadcast.highBits, width);
        if (source)
          return this.changed(
            makeBinary(
              this.module,
              eqOp(width),
              source,
              integerConstant(this.module, width, 0n),
            ),
          );
      }
      return this.changed(
        makeBinary(
          this.module,
          eqOp(width),
          broadcast.highBits,
          integerConstant(this.module, width, target),
        ),
      );
    }
    return null;
  }

  /**
   * A lane comparison first produces one high bit per lane, broadcasts those
   * bits to full-lane masks, then reductions often compare that expansion with
   * zero or all-ones. Compare the compact high-bit representation directly:
   *
   *   broadcast(high) != 0  -> high != 0
   *   ~broadcast(high) != 0 -> high != highMask
   */
  private fuseExpandedLaneReduction(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    if (op !== eqOp(width) && op !== neOp(width)) return null;
    const pair = valueAndConstantOp(expr, width, op);
    if (!pair) return null;
    if (this.booleanZeroMasks && pair.constant === 0n) {
      const reduced = this.fuseBooleanZeroMasks(pair.value, width, op);
      if (reduced) return reduced;
    }

    // The exact carry-isolated detector is sometimes consumed directly,
    // without first being expanded to full-lane masks. Reduce predicates on
    // that compact form before looking for a broadcast:
    //
    //   nonzeroHighBits == 0        -> source == 0
    //   nonzeroHighBits == highMask -> hasZero(source) == 0
    const detector = laneNonzeroDetector(pair.value, width);
    if (detector && pair.constant === 0n) {
      return this.changed(
        makeBinary(
          this.module,
          op,
          detector.source,
          integerConstant(this.module, width, 0n),
        ),
      );
    }
    if (detector && pair.constant === detector.highMask) {
      const hasZero = makeHasZero(
        this.module,
        detector.source,
        detector.highMask,
        detector.shift,
        width,
      );
      if (hasZero)
        return this.changed(
          makeBinary(
            this.module,
            op,
            hasZero,
            integerConstant(this.module, width, 0n),
          ),
        );
    }

    const all = (1n << BigInt(width)) - 1n;
    if (pair.constant !== 0n && pair.constant !== all) return null;

    const broadcast = laneBroadcast(pair.value, width);
    if (!broadcast) return null;
    const target =
      pair.constant === 0n
        ? broadcast.complemented
          ? broadcast.highMask
          : 0n
        : broadcast.complemented
          ? 0n
          : broadcast.highMask;
    if (target === broadcast.highMask) {
      const source = laneNonzeroSource(broadcast.highBits, width);
      const hasZero = source
        ? makeHasZero(
            this.module,
            source,
            broadcast.highMask,
            broadcast.shift,
            width,
          )
        : null;
      if (hasZero)
        return this.changed(
          makeBinary(
            this.module,
            op,
            hasZero,
            integerConstant(this.module, width, 0n),
          ),
        );
    }
    if (target === 0n) {
      const source = laneNonzeroSource(broadcast.highBits, width);
      if (source)
        return this.changed(
          makeBinary(
            this.module,
            op,
            source,
            integerConstant(this.module, width, 0n),
          ),
        );
    }
    return this.changed(
      makeBinary(
        this.module,
        op,
        broadcast.highBits,
        integerConstant(this.module, width, target),
      ),
    );
  }

  /**
   * Cancel a full-lane mask expansion when the consumer immediately keeps
   * only each lane's high bit:
   *
   *   (~((((highBits >> s) * laneMax))) & highBitsMask)
   *     -> highBits ^ highBitsMask
   *
   * Equality followed by bitmask is the common producer/consumer pair.
   */
  private fuseExpandedLaneMask(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    if (op !== andOp(width)) return null;
    const outer = valueAndConstant(expr, width);
    if (!outer) return null;

    let expanded = outer.value;
    let complemented = false;
    if (isComplement(expanded, width)) {
      expanded = complementValue(expanded);
      complemented = true;
    }
    if (
      info(expanded).id !== binaryen.BinaryId ||
      binary(expanded).op !== mulOp(width)
    )
      return null;

    const product = valueAndConstantOp(expanded, width, mulOp(width));
    if (!product || info(product.value).id !== binaryen.BinaryId) return null;
    const shiftNode = binary(product.value);
    if (shiftNode.op !== shrUOp(width)) return null;
    const shiftValue = integerConstantValue(shiftNode.right, width);
    if (shiftValue === null) return null;
    const shift = Number(shiftValue & BigInt(width - 1));

    const high = valueAndConstant(shiftNode.left, width);
    if (!high || high.constant !== outer.constant) return null;
    // This both proves the mask is one high bit per lane and that the multiply
    // is the corresponding broadcast to all bits of that lane.
    if (
      shift === 0 ||
      !isLaneBroadcast(outer.constant, shift, product.constant, width)
    )
      return null;

    if (!complemented) return this.changed(shiftNode.left);
    return this.changed(
      makeBinary(
        this.module,
        xorOp(width),
        shiftNode.left,
        integerConstant(this.module, width, outer.constant),
      ),
    );
  }

  private changed(expr: ExpressionRef): ExpressionRef {
    this.rewrites++;
    return expr;
  }

  private factorScaledSum(expr: ExpressionRef, op: BinaryOp, width: Width): ExpressionRef | null {
    if (op !== addOp(width) && op !== subOp(width)) return null;
    const { left, right } = binary(expr);
    const a = valueAndConstantOp(left, width, mulOp(width));
    const b = valueAndConstantOp(right, width, mulOp(width));
    if (!a || !b || a.constant !== b.constant) return null;
    const sum = makeBinary(this.module, op, a.value, b.value);
    return this.changed(makeBinary(this.module, mulOp(width), sum, integerConstant(this.module, width, a.constant)));
  }

  /** Merge two masked copies of the same pure value into one mask operation. */
  private mergeConstantMasks(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    const isAdd = op === addOp(width);
    if (
      op !== orOp(width) &&
      op !== xorOp(width) &&
      op !== andOp(width) &&
      !isAdd
    )
      return null;

    const left = binary(expr).left;
    const right = binary(expr).right;
    if (
      info(left).id !== binaryen.BinaryId ||
      info(right).id !== binaryen.BinaryId
    )
      return null;

    const childOp = binary(left).op;
    if (childOp !== andOp(width) || binary(right).op !== childOp) return null;
    const l = valueAndConstant(left, width);
    const r = valueAndConstant(right, width);
    if (!l || !r || !sameSimpleValue(l.value, r.value)) return null;

    let mask: bigint;
    if (op === andOp(width)) mask = l.constant & r.constant;
    else if (op === orOp(width)) mask = l.constant | r.constant;
    else if (op === xorOp(width)) mask = l.constant ^ r.constant;
    else {
      if ((l.constant & r.constant) !== 0n) return null;
      mask = l.constant | r.constant;
    }

    return this.changed(
      makeBinary(
        this.module,
        andOp(width),
        l.value,
        integerConstant(this.module, width, mask),
      ),
    );
  }

  /**
   * Factor a common constant mask through a bitwise operation. This turns two
   * mask instructions plus a merge into one merge plus one mask.
   */
  private factorCommonMask(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    if (op !== andOp(width) && op !== orOp(width) && op !== xorOp(width))
      return null;
    const left = binary(expr).left;
    const right = binary(expr).right;
    if (
      info(left).id !== binaryen.BinaryId ||
      info(right).id !== binaryen.BinaryId
    )
      return null;
    const childOp = binary(left).op;
    if (
      (childOp !== andOp(width) && childOp !== orOp(width)) ||
      binary(right).op !== childOp
    )
      return null;
    const l = valueAndConstantOp(left, width, childOp);
    const r = valueAndConstantOp(right, width, childOp);
    if (!l || !r || l.constant !== r.constant) return null;

    const merged = makeBinary(this.module, op, l.value, r.value);
    if (childOp === andOp(width) || op === xorOp(width)) {
      const all = (1n << BigInt(width)) - 1n;
      const mask = childOp === andOp(width) ? l.constant : all ^ l.constant;
      return this.changed(
        makeBinary(
          this.module,
          andOp(width),
          merged,
          integerConstant(this.module, width, mask),
        ),
      );
    }
    return this.changed(
      makeBinary(
        this.module,
        orOp(width),
        merged,
        integerConstant(this.module, width, l.constant),
      ),
    );
  }

  /** Collapse extraction/repacking shift pairs into a single constant mask. */
  private fuseShiftMasks(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    if (op !== shlOp(width) && op !== shrUOp(width)) return null;
    const amount = integerConstantValue(binary(expr).right, width);
    if (amount === null) return null;
    const shift = Number(amount & BigInt(width - 1));
    const left = binary(expr).left;
    if (info(left).id !== binaryen.BinaryId) return null;

    let inner = left;
    let mask: bigint | null = null;
    if (binary(inner).op === andOp(width)) {
      const pair = valueAndConstant(inner, width);
      if (!pair || info(pair.value).id !== binaryen.BinaryId) return null;
      mask = pair.constant;
      inner = pair.value;
    }

    const inverse = op === shlOp(width) ? shrUOp(width) : shlOp(width);
    if (binary(inner).op !== inverse) return null;
    const innerAmount = integerConstantValue(binary(inner).right, width);
    if (
      innerAmount === null ||
      Number(innerAmount & BigInt(width - 1)) !== shift
    )
      return null;

    const all = (1n << BigInt(width)) - 1n;
    let fused =
      op === shlOp(width) ? (all << BigInt(shift)) & all : all >> BigInt(shift);
    if (mask !== null) {
      fused =
        op === shlOp(width)
          ? (mask << BigInt(shift)) & all
          : mask >> BigInt(shift);
    }

    const value = binary(inner).left;
    if (shift === 0 || fused === all) return this.changed(value);
    return this.changed(
      makeBinary(
        this.module,
        andOp(width),
        value,
        integerConstant(this.module, width, fused),
      ),
    );
  }

  /**
   * (a & mask) | (b & ~mask) -> b ^ ((a ^ b) & mask)
   *
   * This is the scalar SWAR form of bitselect and removes one logical op.
   * Values are restricted to cheap leaves so copying b cannot duplicate work.
   */
  private fuseBitselect(
    expr: ExpressionRef,
    op: BinaryOp,
    width: Width,
  ): ExpressionRef | null {
    if (op !== orOp(width) && op !== xorOp(width)) return null;
    const left = maskedValue(binary(expr).left, width);
    const right = maskedValue(binary(expr).right, width);
    if (!left || !right || left.complemented === right.complemented)
      return null;

    const plain = left.complemented ? right : left;
    const inverse = left.complemented ? left : right;
    if (
      !sameSimpleValue(plain.mask, inverse.mask) ||
      !isCheapLeaf(plain.value) ||
      !isCheapLeaf(inverse.value)
    )
      return null;

    const inverseCopy = this.module.copyExpression(inverse.value);
    return this.changed(
      makeBinary(
        this.module,
        xorOp(width),
        inverse.value,
        makeBinary(
          this.module,
          andOp(width),
          makeBinary(this.module, xorOp(width), plain.value, inverseCopy),
          plain.mask,
        ),
      ),
    );
  }
}

/**
 * Build the reduced borrow-based zero-lane predicate:
 *   ((x - laneOnes) & ~x & laneHighBits)
 *
 * Borrow propagation can mark an adjacent lane, so this is unsuitable for a
 * lane bitmask. It is exact for the only property used here: zero iff no lane
 * is zero. A local.tee is evaluated once and reused through a local.get.
 */
function makeHasZero(
  module: Module,
  source: ExpressionRef,
  highMask: bigint,
  shift: number,
  width: Width,
): ExpressionRef | null {
  let second: ExpressionRef;
  const sourceInfo = info(source);
  if (
    sourceInfo.id === binaryen.LocalSetId &&
    (sourceInfo as binaryen.LocalSetInfo).isTee
  ) {
    const local = sourceInfo as binaryen.LocalSetInfo;
    second = module.local.get(local.index, sourceInfo.type);
  } else if (isCheapLeaf(source)) {
    second = module.copyExpression(source);
  } else return null;

  const all = (1n << BigInt(width)) - 1n;
  const laneOnes = highMask >> BigInt(shift);
  const difference = makeBinary(
    module,
    subOp(width),
    source,
    integerConstant(module, width, laneOnes),
  );
  const inverse = makeBinary(
    module,
    xorOp(width),
    second,
    integerConstant(module, width, all),
  );
  return makeBinary(
    module,
    andOp(width),
    makeBinary(module, andOp(width), difference, inverse),
    integerConstant(module, width, highMask),
  );
}

function isLaneBroadcast(
  highMask: bigint,
  shift: number,
  laneMask: bigint,
  width: Width,
): boolean {
  const all = (1n << BigInt(width)) - 1n;
  let occupied = 0n;
  for (let bitIndex = 0; bitIndex < width; bitIndex++) {
    const bit = 1n << BigInt(bitIndex);
    if ((highMask & bit) === 0n) continue;
    if (bitIndex < shift) return false;
    const expansion = ((bit >> BigInt(shift)) * laneMask) & all;
    if ((expansion & highMask) !== bit || (occupied & expansion) !== 0n)
      return false;
    occupied |= expansion;
  }
  return occupied === all;
}

export function optimizeSwarExpressions(
  module: Module, functions?: ReadonlySet<number>, inlineCtz64 = false, inlineCtz32?: Ctz32Schedule,
): SwarOptimizationStats {
  let expressions = 0;
  let rewrites = 0;

  // A replacement can expose a new outer pattern (for example, contracting a
  // full-lane broadcast first exposes its compact nonzero-lane detector).
  // Resolve those expression islands to a fixed point. The inline count
  // consumes the original ctz in one pass. The mask rewrites typically
  // converge in two sweeps; the cap guards against repeated matches.
  for (let pass = 0; pass < 8; pass++) {
    const optimizer = new SwarRewriter(module, inlineCtz32, inlineCtz64);
    if (functions) {
      for (const fn of functions) optimizer.runFunction(fn);
    } else optimizer.run();
    expressions += optimizer.expressions;
    rewrites += optimizer.rewrites;
    if (optimizer.rewrites === 0) break;
  }
  return { expressions, rewrites };
}

/** Contract full-word rotations after packed scratch accesses become locals. */
export function foldScalarRotations(module: Module, normalize = false): number {
  class Rotations extends ExpressionRewriter {
    rewrites = 0;
    readonly changedFunctions = new Set<number>();

    protected rewrite(expr: ExpressionRef): ExpressionRef {
      if (binaryen.getExpressionId(expr) !== binaryen.BinaryId) return expr;
      const { op, left, right } = binary(expr);
      const width = widthOf(op);
      if (!width || (op !== orOp(width) && op !== xorOp(width))) return expr;
      if (binaryen.getExpressionId(left) !== binaryen.BinaryId ||
          binaryen.getExpressionId(right) !== binaryen.BinaryId) return expr;
      const first = binary(left), second = binary(right);
      const leftFirst = first.op === shlOp(width);
      if (leftFirst ? second.op !== shrUOp(width) :
        first.op !== shrUOp(width) || second.op !== shlOp(width)) return expr;
      const a = integerConstantValue(first.right, width);
      const c = integerConstantValue(second.right, width);
      if (a === null || c === null) return expr;
      const mask = BigInt(width - 1);
      const count = a & mask;
      if (count + (c & mask) !== BigInt(width)) return expr;
      const input = info(first.left) as binaryen.LocalSetInfo;
      const repeated = info(second.left) as binaryen.LocalGetInfo;
      if ((input.id !== binaryen.LocalGetId && (input.id !== binaryen.LocalSetId || !input.isTee)) ||
          repeated.id !== binaryen.LocalGetId || repeated.index !== input.index) return expr;
      // Preserve the first operand's assignment and evaluation order.
      const lane = width === 64 ? module.i64 : module.i32;
      const rotate = leftFirst ? lane.rotl : lane.rotr;
      ++this.rewrites;
      this.changedFunctions.add(this.currentFunction);
      return rotate(first.left, first.right);
    }
  }
  const rotations = new Rotations(module);
  rotations.run();
  if (normalize) {
    // A packed half can still carry redundant tees or a split shift after
    // scratch localization. Revisit only functions where a rotation fired.
    for (const fn of rotations.changedFunctions) {
      module.optimizeFunction(fn);
      rotations.runFunction(fn);
    }
  }
  return rotations.rewrites;
}

function widthOf(op: BinaryOp): Width | null {
  return op >= binaryen.AddInt32 && op <= binaryen.GeUInt32
    ? 32
    : op >= binaryen.AddInt64 && op <= binaryen.GeUInt64
      ? 64
      : null;
}

function andOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.AndInt32 : binaryen.AndInt64;
}
function orOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.OrInt32 : binaryen.OrInt64;
}
function xorOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.XorInt32 : binaryen.XorInt64;
}
function shlOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.ShlInt32 : binaryen.ShlInt64;
}
function mulOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.MulInt32 : binaryen.MulInt64;
}
function addOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.AddInt32 : binaryen.AddInt64;
}
function subOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.SubInt32 : binaryen.SubInt64;
}
function shrUOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.ShrUInt32 : binaryen.ShrUInt64;
}
function eqOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.EqInt32 : binaryen.EqInt64;
}
function neOp(width: Width): BinaryOp {
  return width === 32 ? binaryen.NeInt32 : binaryen.NeInt64;
}

function laneBroadcast(
  expr: ExpressionRef,
  width: Width,
): LaneBroadcast | null {
  let expanded = expr;
  const expandedInfo = info(expanded);
  if (
    expandedInfo.id === binaryen.LocalSetId &&
    (expandedInfo as binaryen.LocalSetInfo).isTee
  ) {
    expanded = (expandedInfo as binaryen.LocalSetInfo).value;
  }
  let complemented = false;
  if (isComplement(expanded, width)) {
    expanded = complementValue(expanded);
    complemented = true;
  }
  const product = valueAndConstantOp(expanded, width, mulOp(width));
  if (!product || info(product.value).id !== binaryen.BinaryId) return null;
  const shiftNode = binary(product.value);
  if (shiftNode.op !== shrUOp(width)) return null;
  const shiftValue = integerConstantValue(shiftNode.right, width);
  if (shiftValue === null) return null;
  const shift = Number(shiftValue & BigInt(width - 1));
  const high = valueAndConstant(shiftNode.left, width);
  if (
    !high ||
    shift === 0 ||
    !isLaneBroadcast(high.constant, shift, product.constant, width)
  )
    return null;
  return {
    highBits: shiftNode.left,
    highMask: high.constant,
    shift,
    complemented,
  };
}

/** Match the exact carry-isolated SWAR nonzero-lane detector used by bitmask_lane. */
function laneNonzeroSource(
  expr: ExpressionRef,
  width: Width,
): ExpressionRef | null {
  return laneNonzeroDetector(expr, width)?.source ?? null;
}

function laneNonzeroDetector(
  expr: ExpressionRef,
  width: Width,
): LaneNonzeroDetector | null {
  const outer = valueAndConstant(expr, width);
  return outer ? laneNonzeroBits(outer.value, width, outer.constant) : null;
}

function laneNonzeroBits(
  bits: ExpressionRef,
  width: Width,
  highMask: bigint,
): LaneNonzeroDetector | null {
  if (info(bits).id !== binaryen.BinaryId || binary(bits).op !== orOp(width)) return null;
  const all = (1n << BigInt(width)) - 1n;
  const lowMask = all ^ highMask;
  const shift = trailingZeroes(highMask, width);
  const laneMask = (1n << BigInt(shift + 1)) - 1n;
  if (shift === 0 || !isLaneBroadcast(highMask, shift, laneMask, width))
    return null;
  const { left, right } = binary(bits);
  for (const [sumExpr, source] of [
    [left, right],
    [right, left],
  ] as const) {
    const sum = valueAndConstantOp(
      sumExpr,
      width,
      width === 32 ? binaryen.AddInt32 : binaryen.AddInt64,
    );
    if (!sum || sum.constant !== lowMask) continue;
    const masked = valueAndConstant(sum.value, width);
    if (!masked || masked.constant !== lowMask ||
        !sameValueReference(masked.value, source)) continue;
    const readInSum = info(masked.value).id;
    const otherRead = info(source).id;
    // A tee can stand in for the common value only when its read follows it.
    if ((readInSum === binaryen.LocalSetId &&
        (otherRead !== binaryen.LocalGetId || sumExpr !== left)) ||
        (otherRead === binaryen.LocalSetId &&
        (readInSum !== binaryen.LocalGetId || sumExpr !== right))) continue;
    return {
      source: readInSum === binaryen.LocalSetId ? masked.value : source,
      highMask,
      shift,
    };
  }
  return null;
}

function trailingZeroes(value: bigint, width: Width): number {
  for (let shift = 0; shift < width; shift++) {
    if ((value & (1n << BigInt(shift))) !== 0n) return shift;
  }
  return width;
}

export function integerConstantValue(
  expr: ExpressionRef,
  width: Width,
): bigint | null {
  if (binaryen.getExpressionId(expr) !== binaryen.ConstId) return null;
  const value = (info(expr) as binaryen.ConstInfo).value;
  if (width === 32) return BigInt((value as number) >>> 0);
  if (typeof value === "bigint") return BigInt.asUintN(64, value);
  const parts = value as { low: number; high: number };
  const lo = BigInt(parts.low >>> 0);
  const hi = BigInt(parts.high >>> 0);
  return (hi << 32n) | lo;
}

function integerConstant(
  module: Module,
  width: Width,
  value: bigint,
): ExpressionRef {
  if (width === 32) return module.i32.const(Number(value & 0xffff_ffffn) | 0);
  return module.i64.const(BigInt.asIntN(64, value));
}

function makeBinary(
  module: Module,
  op: BinaryOp,
  left: ExpressionRef,
  right: ExpressionRef,
): ExpressionRef {
  return raw._BinaryenBinary(module.ptr, op, left, right);
}

function valueAndConstant(
  expr: ExpressionRef,
  width: Width,
): { value: ExpressionRef; constant: bigint } | null {
  if (info(expr).id !== binaryen.BinaryId || binary(expr).op !== andOp(width))
    return null;
  const { left, right } = binary(expr);
  const rc = integerConstantValue(right, width);
  if (rc !== null) return { value: left, constant: rc };
  const lc = integerConstantValue(left, width);
  return lc === null ? null : { value: right, constant: lc };
}

function valueAndConstantOp(
  expr: ExpressionRef,
  width: Width,
  op: BinaryOp,
): { value: ExpressionRef; constant: bigint } | null {
  if (info(expr).id !== binaryen.BinaryId || binary(expr).op !== op)
    return null;
  const { left, right } = binary(expr);
  const rc = integerConstantValue(right, width);
  if (rc !== null) return { value: left, constant: rc };
  const lc = integerConstantValue(left, width);
  return lc === null ? null : { value: right, constant: lc };
}

function maskedValue(expr: ExpressionRef, width: Width): MaskedValue | null {
  if (info(expr).id !== binaryen.BinaryId || binary(expr).op !== andOp(width))
    return null;
  let { left: value, right: mask } = binary(expr);
  if (isComplement(value, width)) [value, mask] = [mask, value];
  if (isComplement(mask, width)) {
    return {
      value,
      mask: complementValue(mask),
      complemented: true,
    };
  }
  return { value, mask, complemented: false };
}

function isComplement(expr: ExpressionRef, width: Width): boolean {
  if (info(expr).id !== binaryen.BinaryId || binary(expr).op !== xorOp(width))
    return false;
  const all = (1n << BigInt(width)) - 1n;
  return (
    integerConstantValue(binary(expr).left, width) === all ||
    integerConstantValue(binary(expr).right, width) === all
  );
}

function complementValue(expr: ExpressionRef): ExpressionRef {
  const { left, right } = binary(expr);
  return info(left).id === binaryen.ConstId ? right : left;
}

function isCheapLeaf(expr: ExpressionRef): boolean {
  const id = info(expr).id;
  return (
    id === binaryen.LocalGetId ||
    id === binaryen.GlobalGetId ||
    id === binaryen.ConstId
  );
}

function sameSimpleValue(a: ExpressionRef, b: ExpressionRef): boolean {
  const ai = info(a);
  const bi = info(b);
  const aid = ai.id;
  if (aid !== bi.id || ai.type !== bi.type) return false;
  switch (aid) {
    case binaryen.LocalGetId:
      return (
        (ai as binaryen.LocalGetInfo).index ===
        (bi as binaryen.LocalGetInfo).index
      );
    case binaryen.GlobalGetId:
      return (
        (ai as binaryen.GlobalGetInfo).name ===
        (bi as binaryen.GlobalGetInfo).name
      );
    case binaryen.ConstId:
      return (
        (ai as binaryen.ConstInfo).value === (bi as binaryen.ConstInfo).value
      );
    default:
      return false;
  }
}

function sameValueReference(a: ExpressionRef, b: ExpressionRef): boolean {
  const ai = info(a);
  const bi = info(b);
  if (
    (ai.id === binaryen.LocalGetId || ai.id === binaryen.LocalSetId) &&
    (bi.id === binaryen.LocalGetId || bi.id === binaryen.LocalSetId)
  ) {
    const aLocal = ai as binaryen.LocalGetInfo | binaryen.LocalSetInfo;
    const bLocal = bi as binaryen.LocalGetInfo | binaryen.LocalSetInfo;
    return (
      aLocal.index === bLocal.index &&
      (ai.id !== binaryen.LocalSetId || (ai as binaryen.LocalSetInfo).isTee) &&
      (bi.id !== binaryen.LocalSetId || (bi as binaryen.LocalSetInfo).isTee)
    );
  }
  return sameSimpleValue(a, b);
}

function info(expr: ExpressionRef): binaryen.ExpressionInfo {
  return binaryen.getExpressionInfo(expr);
}

function binary(expr: ExpressionRef): binaryen.BinaryInfo {
  return binaryen.getExpressionInfo(expr) as binaryen.BinaryInfo;
}
