import {
  CallExpression, Expression, FunctionDeclaration, IntegerLiteralExpression, PropertyAccessExpression, Statement,
  Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { wordStreamLoops, wordStreamName as name, wordStreamSetup, type WordStreamSetup } from "./word-stream-loop.js";

function call(expr: Expression, ns: string, op: string): CallExpression | undefined {
  return expr instanceof CallExpression && expr.expression instanceof PropertyAccessExpression &&
      name(expr.expression.expression) === ns && expr.expression.property.text === op &&
      !expr.typeArguments?.length ? expr : undefined;
}

function integer(expr: Expression): number | undefined {
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus &&
      expr.operand instanceof IntegerLiteralExpression) return -i64_to_f64(expr.operand.value);
  return expr instanceof IntegerLiteralExpression ? i64_to_f64(expr.value) : undefined;
}

type MaskWindow = { src: string; bound: number; combine: "|" | "&"; taps: number; signed?: boolean; invert?: boolean };

function matchExtremaComparison(expr: Expression, aliases: ReadonlyMap<string, Expression>): MaskWindow | undefined {
  for (const signed of [false, true]) {
    const suffix = signed ? "s" : "u";
    for (const relation of ["gt", "ge", "lt", "le"]) {
      const test = call(expr, "i8x16", relation + "_" + suffix);
      if (!test || test.args.length !== 2) continue;
      const window = aliases.size ? aliases.get(name(test.args[0]) ?? "") : test.args[0];
      if (!window) return;
      const splat = call(test.args[1], "i8x16", "splat");
      const literal = splat?.args.length === 1 ? integer(splat.args[0]) : undefined;
      if (literal === undefined || literal < -128 || literal > 127) return;
      const bound = ((literal & 255) ^ (signed ? 128 : 0)) - (relation === "ge" || relation === "lt" ? 1 : 0);
      if (bound < 0) return;
      for (const max of [true, false]) {
        const op = (max ? "max_" : "min_") + suffix;
        const inputs: number[] = [];
        let source: string | undefined;
        function visit(term: Expression, depth: number): boolean {
          const load = call(term, "v128", "load");
          if (load && load.args.length >= 1 && load.args.length <= 2) {
            const src = name(load.args[0]);
            const offset = load.args.length === 2 ? integer(load.args[1]) : 0;
            if (!src || (source !== undefined && src !== source) || offset === undefined || inputs.length === 5)
              return false;
            source = src;
            inputs.push(offset);
            return true;
          }
          const join = depth < 4 ? call(term, "i8x16", op) : undefined;
          return !!join && join.args.length === 2 && visit(join.args[0], depth + 1) && visit(join.args[1], depth + 1);
        }
        if (visit(window, 0) && source && inputs.length >= 3 &&
            inputs.sort((a, b) => a - b).every((offset, i) => offset === i)) {
          return { src: source, bound, combine: max ? "|" : "&", taps: inputs.length, signed,
            invert: relation === "lt" || relation === "le" };
        }
      }
    }
  }
  return undefined;
}

function match(expr: Expression, aliases: ReadonlyMap<string, Expression>, extremaOnly: boolean): MaskWindow | undefined {
  if (aliases.size > 1) return;
  const extrema = matchExtremaComparison(expr, aliases);
  if (extrema) return extrema;
  if (aliases.size || extremaOnly) return;
  for (const op of ["or", "and"] as const) {
    const outer = call(expr, "v128", op);
    if (!outer || outer.args.length !== 2) continue;
    const inner = call(outer.args[0], "v128", op);
    if (!inner || inner.args.length !== 2) continue;
    const tests = [...inner.args, outer.args[1]].map(term => {
      const gt = call(term, "i8x16", "gt_u");
      if (!gt || gt.args.length !== 2) return;
      const splat = call(gt.args[1], "i8x16", "splat");
      const load = call(gt.args[0], "v128", "load");
      if (!splat || splat.args.length !== 1 || !load || load.args.length < 1 || load.args.length > 2) return;
      const bound = integer(splat.args[0]);
      const src = name(load.args[0]);
      const offset = load.args.length === 1 ? 0 : integer(load.args[1]);
      if (bound === undefined || bound < -128 || bound > 127 || !src || offset === undefined) return;
      return { src, bound: bound & 255, offset };
    });
    const first = tests[0];
    if (first && tests.every((test, i) => test && test.src === first.src && test.bound === first.bound && test.offset === i))
      return { src: first.src, bound: first.bound, combine: op === "or" ? "|" : "&", taps: 3 };
  }
  return undefined;
  return undefined;
}

function streamBody(helper: string, prefix: string, { bound, combine, taps, signed, invert }: MaskWindow, width: number): string {
  const mask = (result: string) => {
    const expanded = `(${result} << 1) - (${result} >> 7)`;
    return invert ? `~(${expanded})` : expanded;
  };
  function flags(offset: number) {
    const load = `load<u64>(src, ${offset})`;
    const data = signed ? `(${load} ^ 0x8080808080808080)` : load;
    const lowBias = "0x" + (127 - (bound & 127)).toString(16).padStart(2, "0").repeat(8);
    // The carry from seven low bits supplies one comparison flag per byte.
    return `${prefix}.greaterByteFlags<${bound < 128 ? "bool" : "i32"}>(${data}, ${lowBias})`;
  }
  const steps: string[] = [];
  const flag = (word: number) => word === 0 ? "lo" : word === 1 ? "hi" : "flags" + word;
  for (let i = 2; i < width * 2 + 2; ++i)
    steps.push(`const ${flag(i)} = ${flags(i * 8)};`);
  for (let i = 0; i < width * 2; ++i) {
    const a = flag(i), b = flag(i + 1), result = "mask" + i;
    const shifted = Array.from({ length: taps - 1 }, (_, tap) => `((${a} >> ${(tap + 1) * 8}) | (${b} << ${(7 - tap) * 8}))`);
    steps.push(`const ${result} = ${[a, ...shifted].join(" " + combine + " ")};`);
    steps.push(`store<u64>(dst, ${mask(result)}, ${i * 8});`);
  }
  const exact = (base: number) => Array.from({ length: taps }, (_, tap) => flags(base + tap)).join(" " + combine + " ");
  const guard = `
    const size = u64(blocks) << 4;
    const srcEnd = u64(src) + size + ${taps - 1}, dstEnd = u64(dst) + size;
    const limit = u64(memory.size()) << 16;
  `;
  const safe = "srcEnd <= limit && dstEnd <= limit && (dst <= src || u64(dst) >= srcEnd)";
  // Leave one original vector. It needs less than a full word of lookahead.
  const fast = `
    const stop = dst + (usize(done) << 4);
    let lo = ${flags(0)}, hi = ${flags(8)};
    while (dst != stop) {
      ${steps.join("\n")}
      lo = ${flag(width * 2)};
      hi = ${flag(width * 2 + 1)};
      src += ${width * 16};
      dst += ${width * 16};
    }
  `;
  const groupCount = `(blocks - 1) & ${~(width - 1)}`;
  const body = signed === undefined ? `
    if (blocks <= ${width}) return 0;
    ${guard}
    if (!(${safe})) return 0;
    const done = ${groupCount};
    ${fast}
    return done;
  ` : `
    ${guard}
    let done: u32 = 0;
    if (blocks > ${width} && ${safe}) {
      done = ${groupCount};
      ${fast}
    }
    // Read both halves before the high store checks the destination's end.
    for (; done < blocks; ++done) {
      const low = ${exact(0)};
      const high = ${exact(8)};
      ${prefix}.write(dst, ${mask("low")}, ${mask("high")});
      dst += 16;
      src += 16;
    }
    return blocks;
  `;
  return `
    function ${helper}(dst: usize, src: usize, blocks: u32): u32 {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4) return 0;
      ${body}
    }
  `;
}

/** Carry byte comparison flags across neighboring windows before widening the stored mask. */
export function streamBinaryMorphology(fn: FunctionDeclaration, prefix: string, width: number,
  definitions: string[], parse: (text: string) => Statement, extremaOnly = false,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of wordStreamLoops(fn, 2, true)) {
    const store = call(stream.call, "v128", "store");
    const form = store && match(store.args[1], stream.aliases, extremaOnly);
    if (!form || form.src === stream.dst || !stream.cursors.includes(form.src)) continue;
    const helper = `${prefix}BinaryMorphology${definitions.length}`;
    definitions.push(streamBody(helper, prefix, form, width));
    result.push(wordStreamSetup(stream, [form.src], helper, parse, form.signed !== undefined));
  }
  return result;
}
