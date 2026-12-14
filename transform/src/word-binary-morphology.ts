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

function match(expr: Expression) {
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
      return { src: first.src, bound: first.bound, combine: op === "or" ? "|" : "&" };
  }
  return undefined;
}

function streamBody(helper: string, prefix: string, bound: number, combine: string, width: number): string {
  function flags(offset: number) {
    const data = `load<u64>(src, ${offset})`;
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
    steps.push(`const ${result} = ${a} ${combine} ((${a} >> 8) | (${b} << 56)) ${combine} ((${a} >> 16) | (${b} << 48));`);
    steps.push(`store<u64>(dst, (${result} << 1) - (${result} >> 7), ${i * 8});`);
  }
  return `
    function ${helper}(dst: usize, src: usize, blocks: u32): u32 {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks <= ${width}) return 0;
      const size = u64(blocks) << 4;
      const srcEnd = u64(src) + size + 2, dstEnd = u64(dst) + size;
      const limit = u64(memory.size()) << 16;
      if (srcEnd > limit || dstEnd > limit || (dst > src && u64(dst) < srcEnd)) return 0;
      // The last vector needs only two extra bytes. Its original loads
      // handle that boundary without reading a full additional word.
      const done = (blocks - 1) & ${~(width - 1)};
      const stop = dst + (usize(done) << 4);
      let lo = ${flags(0)}, hi = ${flags(8)};
      while (dst != stop) {
        ${steps.join("\n")}
        lo = ${flag(width * 2)};
        hi = ${flag(width * 2 + 1)};
        src += ${width * 16};
        dst += ${width * 16};
      }
      return done;
    }
  `;
}

/** Carry byte comparison flags across neighboring windows before widening the stored mask. */
export function streamBinaryMorphology(fn: FunctionDeclaration, prefix: string, width: number,
  definitions: string[], parse: (text: string) => Statement,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of wordStreamLoops(fn, 2)) {
    const store = call(stream.call, "v128", "store");
    const form = store && match(store.args[1]);
    if (!form || form.src === stream.dst || !stream.cursors.includes(form.src)) continue;
    const helper = `${prefix}BinaryMorphology${definitions.length}`;
    definitions.push(streamBody(helper, prefix, form.bound, form.combine, width));
    result.push(wordStreamSetup(stream, [form.src], helper, parse));
  }
  return result;
}
