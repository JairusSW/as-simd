import {
  AssertionExpression, CallExpression, Expression, FunctionDeclaration, IntegerLiteralExpression, PropertyAccessExpression, Statement,
  Token, UnaryPrefixExpression,
} from "assemblyscript/dist/assemblyscript.js";
import { resolveWordLocals, wordStreamLoops, wordStreamName as name, wordStreamSetup, type WordStreamSetup } from "./word-stream-loop.js";
import { simpleType } from "./source-tree.js";
import { simdTarget } from "./target.js";
import { windowShifts } from "./window-intervals.js";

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

type RuntimePredicate = { input: Expression; bound: string; signed: boolean; previous: boolean; invert: boolean };
type RuntimeWindow = Omit<RuntimePredicate, "input"> & { src: string; taps: number; combine: "|" | "&" };
export type RuntimeWordMorphology = "packed" | "pairs";

function runtimePredicate(expr: Expression, resolve: (expr: Expression) => Expression,
  lane: (expr: CallExpression) => string | undefined): RuntimePredicate | undefined {
  if (!(expr instanceof CallExpression) || expr.args.length !== 2) return;
  const operation = /^(gt|ge|lt|le)<([iu])8>$/.exec(lane(expr) ?? "");
  if (!operation) return;
  const reversed = { gt: "lt", ge: "le", lt: "gt", le: "ge" } as const;
  for (const side of [1, 0]) {
    const splat = resolve(expr.args[side]);
    if (!(splat instanceof CallExpression) || splat.args.length !== 1 ||
        (lane(splat) !== "splat<i8>" && lane(splat) !== "splat<u8>")) continue;
    const arg = splat.args[0];
    const value = arg instanceof AssertionExpression &&
      (simpleType(arg.toType ?? undefined, "i8") || simpleType(arg.toType ?? undefined, "u8")) ? arg.expression : arg;
    const bound = name(value);
    if (!bound) continue;
    const relation = side ? operation[1] : reversed[operation[1] as keyof typeof reversed];
    return { input: resolve(expr.args[1 - side]), bound, signed: operation[2] === "i",
      previous: relation === "ge" || relation === "lt", invert: relation === "lt" || relation === "le" };
  }
  return undefined;
}

function runtimeWindow(expr: Expression, resolve: (expr: Expression) => Expression,
  lane: (expr: CallExpression) => string | undefined): RuntimeWindow | undefined {
  const root = resolve(expr);
  let source: string | undefined;
  const offsets: number[] = [];
  function read(input: Expression): boolean {
    const load = call(resolve(input), "v128", "load");
    if (!load || load.args.length < 1 || load.args.length > 2 || offsets.length >= 9) return false;
    const ptr = name(load.args[0]);
    const offset = load.args.length === 1 ? 0 : integer(load.args[1]);
    if (!ptr || offset === undefined || source !== undefined && source !== ptr) return false;
    source = ptr;
    offsets.push(offset);
    return true;
  }
  function flatten(input: Expression, matches: (expr: CallExpression) => boolean,
    leaf: (arg: Expression) => boolean, depth = 0): boolean {
    if (depth > 8) return false;
    const expr = resolve(input);
    return expr instanceof CallExpression && expr.args.length === 2 && matches(expr)
      ? flatten(expr.args[0], matches, leaf, depth + 1) && flatten(expr.args[1], matches, leaf, depth + 1)
      : leaf(expr);
  }
  const result = (predicate: RuntimePredicate, combine: "|" | "&"): RuntimeWindow | undefined => {
    if (!source || offsets.length < 3 || !offsets.sort((a, b) => a - b).every((offset, index) => offset === index)) return;
    const { bound, signed, previous, invert } = predicate;
    return { src: source, bound, combine, signed, previous, invert, taps: offsets.length };
  };
  let predicate = runtimePredicate(root, resolve, lane);
  if (predicate) {
    const type = predicate.signed ? "i8" : "u8";
    for (const [op, combine] of [["max", "|"], ["min", "&"]] as const) {
      if (flatten(predicate.input, value => lane(value) === `${op}<${type}>`, read)) {
        const candidate = result(predicate, combine);
        if (candidate) return candidate;
      }
      offsets.length = 0;
      source = undefined;
    }
    return;
  }
  for (const op of ["or", "and"] as const) {
    predicate = undefined;
    const readPredicate = (term: Expression) => {
      const next = runtimePredicate(term, resolve, lane);
      if (!next || predicate && (next.bound !== predicate.bound || next.signed !== predicate.signed ||
          next.previous !== predicate.previous || next.invert !== predicate.invert)) return false;
      predicate = next;
      return read(next.input);
    };
    if (flatten(root, value => !!call(value, "v128", op), readPredicate) && predicate) {
      const matched = predicate as RuntimePredicate;
      const candidate = result(matched, (op === "or") !== matched.invert ? "|" : "&");
      if (candidate) return candidate;
    }
    offsets.length = 0;
    source = undefined;
  }
  return undefined;
}

function runtimeFlags(prefix: string, signed: boolean, offset: number, low: boolean): string {
  const load = `load<u64>(src, ${offset})`;
  const data = signed ? `(${load} ^ 0x8080808080808080)` : load;
  return `${prefix}.greaterByteFlags<${low ? "bool" : "i32"}>(${data}, bias)`;
}

function runtimeStreamBody(helper: string, prefix: string, window: RuntimeWindow, layout: RuntimeWordMorphology): string {
  const { combine, taps, signed, previous, invert } = window;
  const width = 2;
  const pairs = layout === "pairs";
  const gather = pairs ? "0x8040201008040201" : "0x0102040810204080";
  function body(low: boolean): string {
    const flags = (offset: number) => {
      const value = runtimeFlags(prefix, signed, offset, low);
      // The eight sign bits occupy disjoint positions after multiplication.
      return `u32(((${value} >> 7) * ${gather}) >> 56)`;
    };
    const steps: string[] = [];
    for (let i = 0; i < width * 2; i += pairs ? 2 : 1) {
      const next = `next${i}`, result = `mask${i}`;
      steps.push(`const ${next} = ${flags((i + 1) * 8)};`);
      if (pairs) {
        // The gather reverses bit order, so a left shift brings the
        // next input position into the current one. Three packed
        // words cover both result groups and their eight-byte halo.
        const halo = `halo${i}`;
        steps.push(`const ${halo} = ${flags((i + 2) * 8)};
          let ${result} = (carried << 16) | (${next} << 8) | ${halo};`);
        for (const shift of windowShifts(taps, 1, 1)) steps.push(`${result} ${combine}= ${result} << ${shift};`);
        for (let half = 0; half < 2; half++) {
          const bits = `u64((${result} >> ${16 - 8 * half}) & 255)`;
          const flags = `((${bits} * ${gather}) & 0x8080808080808080)`;
          steps.push(`store<u64>(dst, ${invert ? "~" : ""}((${flags} >> 7) * 255), ${(i + half) * 8});`);
        }
        steps.push(`carried = ${halo};`);
      } else {
        steps.push(`let ${result} = carried | (${next} << 8);`);
        for (const shift of windowShifts(taps, 1, 1)) steps.push(`${result} ${combine}= ${result} >> ${shift};`);
        // Deposit the highest bit separately so multiplication cannot
        // overlap the first and last input bits in adjacent bytes.
        steps.push(`const bits${i} = u64(${result} & 255);
          const lanes${i} = ((bits${i} & 127) * 0x0002040810204081 & 0x0101010101010101)
            | ((bits${i} & 128) << 49);
          store<u64>(dst, ${invert ? "~" : ""}(lanes${i} * 255), ${i * 8});`);
      }
      if (!pairs) steps.push(`carried = ${next};`);
    }
    return `
      let carried = ${flags(0)};
      while (dst != stop) {
        ${steps.join("\n")}
        src += ${width * 16};
        dst += ${width * 16};
      }
    `;
  }
  return `
    function ${helper}(dst: usize, src: usize, cutoff: u32, blocks: u32): u32 {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks <= ${width} || blocks >= 0x10000000) return 0;
      const span = u64(blocks) << 4, extent = u64(memory.size()) << 16;
      const end = u64(src) + span + ${taps - 1};
      if (end > extent || u64(dst) + span > extent || (dst > src && u64(dst) < end)) return 0;
      const ordered = (cutoff & 255) ${signed ? "^ 128" : ""};
      ${previous ? `if (ordered == 0) { memory.fill(dst, ${invert ? 0 : 255}, usize(span)); return blocks; }` : ""}
      const bound = ordered ${previous ? "- 1" : ""};
      const bias = u64(127 - (bound & 127)) * 0x0101010101010101;
      const done = (blocks - 1) & ${~(width - 1)};
      const stop = dst + (usize(done) << 4);
      if (bound < 128) { ${body(true)} } else { ${body(false)} }
      return done;
    }
  `;
}

function runtimeOrderedBody(helper: string, fast: string, prefix: string, window: RuntimeWindow): string {
  const { combine, taps, signed, previous, invert } = window;
  const start = `
    function ${helper}(dst: usize, src: usize, cutoff: u32, blocks: u32): u32 {
      let done = ${fast}(dst, src, cutoff, blocks);
      const offset = usize(done) << 4;
      dst += offset;
      src += offset;
  `;
  const advance = "src += 16; dst += 16;";
  if (simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "wago") {
    // Wago's AMD64 backend can miscompile the guarded packed tail.
    // Read each original vector's full neighborhood before either store.
    const type = signed ? "i8" : "u8";
    const relation = previous ? invert ? "<" : ">=" : invert ? "<=" : ">";
    const reduce = combine === "|" ? ">" : "<";
    const reads = Array.from({ length: taps - 1 }, (_, i) =>
      `const tap${i} = load<${type}>(src + lane, ${i + 1});
       if (tap${i} ${reduce} extreme) extreme = tap${i};`).join("\n");
    return `${start}
      const limit = u64(memory.size()) << 16;
      const bound = <${type}>cutoff;
      for (; done < blocks; ++done) {
        if (u64(src) + ${16 + taps - 1} > limit) unreachable();
        let lo: u64 = 0, hi: u64 = 0;
        for (let lane: usize = 0; lane < 16; ++lane) {
          let extreme = load<${type}>(src + lane);
          ${reads}
          const bit = u64(extreme ${relation} bound);
          if (lane < 8) lo |= bit << (lane << 3);
          else hi |= bit << ((lane - 8) << 3);
        }
        ${prefix}.write(dst, lo * 255, hi * 255);
        ${advance}
      }
      return blocks;
    }`;
  }
  const flags = (offset: number, low: boolean) => Array.from({ length: taps }, (_, tap) =>
    runtimeFlags(prefix, signed, offset + tap, low)).join(` ${combine} `);
  const expand = (word: string) => `${invert ? "~" : ""}((${word} << 1) - (${word} >> 7))`;
  const output = (low: boolean) => `
    const lo = ${flags(0, low)}, hi = ${flags(8, low)};
    ${prefix}.write(dst, ${expand("lo")}, ${expand("hi")});
  `;
  const fill = invert ? "u64(0)" : "u64.MAX_VALUE";
  return `${start}
      const ordered = (cutoff & 255) ${signed ? "^ 128" : ""};
      ${previous ? `if (ordered == 0) {
        const limit = u64(memory.size()) << 16;
        for (; done < blocks; ++done) {
          if (u64(src) + ${16 + taps - 1} > limit) unreachable();
          ${prefix}.write(dst, ${fill}, ${fill});
          ${advance}
        }
        return blocks;
      }` : ""}
      const bound = ordered ${previous ? "- 1" : ""};
      const bias = u64(127 - (bound & 127)) * 0x0101010101010101;
      // Read both halves before any overlapping write. The first
      // store checks the destination's highest addressed byte.
      for (; done < blocks; ++done) {
        if (bound < 128) { ${output(true)} } else { ${output(false)} }
        ${advance}
      }
      return blocks;
    }
  `;
}

/** Threshold each word once, then reuse its flags for the neighboring output. */
export function streamRuntimeWordMorphology(fn: FunctionDeclaration, prefix: string, layout: RuntimeWordMorphology,
  lane: (expr: CallExpression) => string | undefined, definitions: string[], parse: (text: string) => Statement): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  const bounds = new Set(fn.signature.parameters.filter(param =>
    ["i8", "u8", "i16", "u16", "i32", "u32"].some(type => simpleType(param.type, type))).map(param => param.name.text));
  for (const stream of wordStreamLoops(fn, 2, true)) {
    if (!call(stream.call, "v128", "store")) continue;
    const resolve = resolveWordLocals(stream.call.args[1], stream.aliases, true);
    const window = resolve && runtimeWindow(stream.call.args[1], resolve, lane);
    if (!window || !bounds.has(window.bound) || window.bound === stream.blocks ||
        stream.cursors.includes(window.bound) || window.src === stream.dst || !stream.cursors.includes(window.src))
      continue;
    const helper = `${prefix}RuntimeMorphology${definitions.length}`;
    const ordered = helper + "Ordered";
    definitions.push(runtimeStreamBody(helper, prefix, window, layout));
    definitions.push(runtimeOrderedBody(ordered, helper, prefix, window));
    result.push(wordStreamSetup(stream, [window.src, window.bound], ordered, parse, true));
  }
  return result;
}
