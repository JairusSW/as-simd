import { CallExpression, type Expression, type FunctionDeclaration, type Statement } from "assemblyscript/dist/assemblyscript.js";
import {
  emitWordCursorLoop, indexedWordLocals, resolveWordLocals, wordCursorLayout, wordIndexedSetup, wordIndexedStreams,
  wordStreamLoops, wordStreamName, wordStreamSetup, type WordStreamSetup,
} from "./word-stream-loop.js";
import { wordEqualRunScanner } from "./word-equal-runs.js";

export const saturationSchedules = ["pair", "quad", "carry", "always", "adaptive", "vector", "bound", "hybrid", "mantissa", "wago-adaptive",
  "split-pair", "split-staged", "split-wide", "split-word", "multiply-mask", "multiply-mask-wide", "multiply-mask-word"] as const;
export type SaturationSchedule = typeof saturationSchedules[number];
export type IndexedSaturationSchedule = "bound" | "staged" | "ordered";
export type UnsignedSaturationSchedule = "unsigned-word" | "unsigned-pair";
type Schedule = SaturationSchedule | UnsignedSaturationSchedule;
type LoopSchedule = Exclude<Schedule, "adaptive" | "wago-adaptive">;
export type Saturation = { a: string; b: string; subtract: boolean; bits: number; unsigned: boolean };

export function matchWordSaturation(value: Expression, vector: (call: CallExpression) => string | undefined,
  lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined,
  resolve: (expr: Expression) => Expression,
): Saturation | undefined {
  if (!(value instanceof CallExpression) || value.args.length !== 2) return;
  const method = /^(add|sub)_sat<([iu])(8|16)>$/.exec(lane(value) ?? "");
  if (!method) return;
  const [a, b] = value.args.map(resolve).map(expr => expr instanceof CallExpression && vector(expr) === "load" &&
    !expr.typeArguments?.length && expr.args.length === 1 ? pointer(expr.args[0]) : undefined);
  return a !== undefined && b !== undefined && a !== b
    ? { a, b, subtract: method[1] === "sub", bits: Number(method[3]), unsigned: method[2] === "u" } : undefined;
}

function saturationWord({ bits, subtract, unsigned }: Saturation, prefix: string): string {
  if (unsigned) return `${prefix}.saturating${subtract ? "Subtract" : "Add"}Word<u${bits}>`;
  return `${prefix}.splitSignedSaturationWord<i${bits}, ${subtract ? "bool" : "i32"}>`;
}

function rawWord(a: string, b: string, subtract: boolean): string {
  return subtract ? `(${a} | top) - (${b} & ~top)` : `(${a} & ~top) + (${b} & ~top)`;
}

function stagedSplitSaturation(bits: number, subtract: boolean, prefix: string, width: number,
  dst: string, src: string, mix: string): string {
  return Array.from({ length: width }, (_, vector) => {
    const halves = [vector * 2, vector * 2 + 1];
    const load = halves.flatMap(i => [
      `const a${i} = load<u64>(${src}, ${i * 8});`,
      `const b${i} = load<u64>(${mix}, ${i * 8});`,
    ]);
    const raw = halves.map(i => `const raw${i} = ${rawWord(`a${i}`, `b${i}`, subtract)};`);
    const store = halves.map(i => {
      const sign = `${subtract ? "~" : ""}b${i}`;
      const result = `${prefix}.clampSplitSaturationWord<i${bits}>(raw${i}, a${i} & ${sign}, a${i} | ${sign})`;
      return `store<u64>(${dst}, ${result}, ${i * 8});`;
    });
    // Issue both guarded arithmetic chains before expanding either
    // word's flags. Only one vector's inputs stay live at a time.
    return [...load, ...raw, ...store].join("\n");
  }).join("\n");
}

function saturationLoop(sat: Saturation, prefix: string, width: number, schedule: LoopSchedule, stageWords: boolean) {
  const { bits, subtract, unsigned } = sat;
  const multiplyMask = schedule.startsWith("multiply-mask");
  return emitWordCursorLoop(["dst", "src", "mix"], width, wordCursorLayout(bits === 16 && !subtract), ([dst, src, mix]) => {
    if (schedule === "split-staged") return stagedSplitSaturation(bits, subtract, prefix, width, dst, src, mix);
    if (unsigned || schedule.startsWith("split-")) {
      const operation = saturationWord(sat, prefix);
      const results = Array.from({ length: width * 2 }, (_, word) => {
        const offset = word * 8;
        const value = `${operation}(load<u64>(${src}, ${offset}), load<u64>(${mix}, ${offset}))`;
        return {
          compute: `const value${word} = ${value};`,
          store: `store<u64>(${dst}, value${word}, ${offset});`,
        };
      });
      return (schedule === "split-word" || schedule === "unsigned-word" || stageWords
        ? results.flatMap(({ compute, store }) => [compute, store])
        : [...results.map(({ compute }) => compute), ...results.map(({ store }) => store)]).join("\n");
    }
    const prepare: string[] = [];
    const wrappedStores: string[] = [];
    const clampedStores: string[] = [];
    const flags: string[] = [];
    const body: string[] = [];
    const flush = () => {
      body.push(...prepare);
      if (multiplyMask || schedule === "always" || schedule === "bound" || schedule === "hybrid" || schedule === "mantissa") {
        body.push(...clampedStores);
      } else {
        body.push(`if ((${flags.join(" | ")}) == 0) {
          ${wrappedStores.join("\n")}
        } else {
          ${clampedStores.join("\n")}
        }`);
      }
      prepare.length = wrappedStores.length = clampedStores.length = flags.length = 0;
    };
    for (let word = 0; word < width * 2; ++word) {
      const offset = word * 8;
      const a = `a${word}`, b = `b${word}`, raw = `raw${word}`, signs = `signs${word}`;
      const wrapped = `w${word}`, overflow = `ov${word}`;
      const other = schedule === "carry" ? `(${b} ^ ${raw})` : signs;
      const flip = schedule === "carry" ? subtract : !subtract;
      let rawSum = rawWord(a, b, subtract);
      if ((schedule === "hybrid" || schedule === "mantissa") && word % 2 === 0) {
        // Three halfwords or six bytes fit in the exact integer range of f64.
        const left = `(${a} ${subtract ? "| top" : "& ~top"})`;
        const right = `(${b} & ~top)`;
        const mask = "<u64>0x0000ffffffffffff";
        const operation = subtract ? "-" : "+";
        if (schedule === "mantissa") {
          // Encode the low words as 2^52 + x and 2^51 + y. The exact sum
          // stays in the 2^52 binade, so its low mantissa bits are x + y.
          // The guarded difference stays in the 2^51 binade, where the
          // fractional field contains twice the nonnegative difference.
          const x = `reinterpret<f64>(0x4330000000000000 | (${left} & ${mask}))`;
          const y = `reinterpret<f64>(0x4320000000000000 | ((${right} & ${mask}) << 1))`;
          const low = `(reinterpret<u64>(${x} ${operation} ${y})${subtract ? " >> 1" : ""}) & ${mask}`;
          rawSum = `((${low}) | ((${left} & ~${mask}) ${operation} (${right} & ~${mask})))`;
        } else {
          const low = `u64(f64(${left} & ${mask}) ${operation} f64(${right} & ${mask}))`;
          rawSum = `(${low} | ((${rawSum}) & ~${mask}))`;
        }
      }
      prepare.push(
        `const ${a} = load<u64>(${src}, ${offset});`,
        `const ${b} = load<u64>(${mix}, ${offset});`,
        `const ${raw} = ${rawSum};`,
        `const ${signs} = ${a} ^ ${b};`,
        `const ${wrapped} = ${raw} ^ (${subtract ? "~" : ""}${signs} & top);`,
        `const ${overflow} = (${a} ^ ${raw}) & ${flip ? "~" : ""}${other} & top;`,
      );
      flags.push(overflow);
      wrappedStores.push(`store<u64>(${dst}, ${wrapped}, ${offset});`);
      // A set overflow flag contributes one all-ones lane to the clear mask.
      // Subtracting one from a positive lane's saturation bit gives MAX.
      let clamp = `${prefix}.clampSignedWord(${wrapped}, ${a}, ${overflow}, ${bits - 1})`;
      if (schedule === "bound" || multiplyMask) {
        const flags = `(${overflow} >> ${bits - 1})`;
        // Multiplying the bottom bits fills disjoint lanes, with no carries.
        const mask = multiplyMask ? `(${flags} * ${2 ** bits - 1})` : `((${overflow} << 1) - ${flags})`;
        const positive = multiplyMask ? `(${flags} & ~(${a} >> ${bits - 1}))` : `((${overflow} & ~${a}) >> ${bits - 1})`;
        clamp = `((${wrapped} & ~${mask}) | (${overflow} - ${positive}))`;
      }
      clampedStores.push(`store<u64>(${dst}, ${clamp}, ${offset});`);
      if (stageWords || schedule === "multiply-mask-word" || schedule === "vector" && word % 2 === 1) flush();
    }
    if (prepare.length) flush();
    return body.join("\n");
  });
}

export function wordSaturationBody(saturation: Saturation, helper: string, prefix: string, schedule: Schedule,
  stageWords = false, equal = "", scanner?: string) {
  const { bits, subtract } = saturation;
  const width = stageWords ? 1 : schedule === "quad" || schedule === "split-wide" || schedule === "multiply-mask-wide" ? 4 : 2;
  const top = bits === 8 ? "0x8080808080808080" : "0x8000800080008000";
  const wago = schedule === "wago-adaptive";
  let loop: string;
  if (!saturation.unsigned && (schedule === "adaptive" || wago) && bits === 16) {
    const overflow = (a: string, b: string) =>
      `(${a} ^ (${rawWord(a, b, subtract)})) & ${subtract ? "" : "~"}(${a} ^ ${b}) & top`;
    // Both paths compute the same clamped samples. The probe only selects
    // a loop and has no store or scratch effects.
    loop = `
      let clipped: u32 = ${wago && subtract ? "u32(blocks < 64)" : "0"};
      const stride = usize(${wago ? "(blocks >> 2) + 1" : "blocks >> 2"}) << 4;
      const probes: usize = ${wago ? "blocks < 64 ? 0 : 4" : "4"};
      // Sample complete vectors at quarters of the proven input spans.
      for (let i: usize = 0; i < probes; ++i) {
        const a = src + i * stride, b = mix + i * stride;
        const a0 = load<u64>(a), b0 = load<u64>(b);
        const a1 = load<u64>(a, 8), b1 = load<u64>(b, 8);
        clipped += u32(((${overflow("a0", "b0")}) | (${overflow("a1", "b1")})) != 0);
      }
      if (${wago && subtract ? "clipped != 0" : "clipped >= 3"}) {
        ${saturationLoop(saturation, prefix, width, wago && !subtract ? "bound" : "always", stageWords)}
      } else {
        ${saturationLoop(saturation, prefix, width, wago && subtract ? "vector" : "pair", stageWords)}
      }
      return done;`;
  } else {
    loop = `${saturationLoop(saturation, prefix, width, schedule === "adaptive" || wago ? "always" : schedule, stageWords)}
      return done;`;
  }
  return `
    function ${helper}(dst: usize, src: usize, mix: usize, blocks: u32): u32 {
      // A full 4 GiB span would wrap the exclusive cursor back to its start.
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 16 || blocks >= 0x10000000) return 0;
      const span = u64(blocks) << 4;
      const limit = u64(memory.size()) << 16;
      const dstEnd = u64(dst) + span, srcEnd = u64(src) + span, mixEnd = u64(mix) + span;
      ${equal ? `if (dstEnd > limit || srcEnd > limit || mixEnd > limit) return 0;${equal}
      if ((dst > src && u64(dst) < srcEnd) || (dst > mix && u64(dst) < mixEnd)) return 0;` :
        `if (dstEnd > limit || srcEnd > limit || mixEnd > limit ||
          (dst > src && u64(dst) < srcEnd) || (dst > mix && u64(dst) < mixEnd)) return 0;`}
      const done = blocks & ${~(width - 1)};
      ${scanner ? `if (done >= 4096) {
        const scanned = done & ~u32(3);
        if (${scanner}(dst, src, mix, usize(scanned) << 4)) return scanned;
      }` : ""}
      const stop = dst + (usize(done) << 4);
      const top: u64 = ${top};
      ${loop}
    }
  `;
}

function orderedSaturationLoop(sat: Saturation, prefix: string): string {
  const word = saturationWord(sat, prefix);
  return `
    while (blocks--) {
      const a0 = load<u64>(src), a1 = load<u64>(src, 8);
      const b0 = load<u64>(mix), b1 = load<u64>(mix, 8);
      // Check the high half before writing either half when the store
      // straddles the end of linear memory.
      store<u64>(dst, ${word}(a1, b1), 8);
      store<u64>(dst, ${word}(a0, b0));
      dst += 16;
      src += 16;
      mix += 16;
    }
  `;
}

function groupedSaturationPrefix(helper: string): string {
  return `
    const done = ${helper}(dst, src, mix, blocks);
    const span = usize(done) << 4;
    dst += span;
    src += span;
    mix += span;
    blocks -= done;
  `;
}

function groupedSaturation(sat: Saturation, helper: string, prefix: string, schedule: Schedule, stageWords: boolean,
  loop: Statement, definitions: string[], scannedLoops?: Set<Statement>): void {
  const scanner = scannedLoops && sat.subtract ? helper + "Scan" : undefined;
  definitions.push(wordSaturationBody(sat, helper, prefix, schedule, stageWords, "", scanner));
  if (!scanner) return;
  const word = saturationWord(sat, prefix);
  definitions.push(wordEqualRunScanner(scanner, (a, b, dst) =>
    Array.from({ length: 8 }, (_, index) => {
      const offset = index * 8;
      return `store<u64>(${dst}, ${word}(load<u64>(${a}, ${offset}), load<u64>(${b}, ${offset})), ${offset});`;
    }).join("\n")));
  scannedLoops!.add(loop);
}

/** Check spans once before interleaving independent loads and grouping overflow tests. */
export function streamWordSaturation(fn: FunctionDeclaration, prefix: string, schedule: (sat: Saturation) => Schedule | undefined,
  vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, definitions: string[],
  statement: (text: string) => Statement, scannedLoops?: Set<Statement>, halfwordScansOnly = false,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of [...wordStreamLoops(fn, 2, true), ...wordStreamLoops(fn, 3, true)]) {
    const { call, aliases } = stream;
    if (vector(call) !== "store" || call.typeArguments?.length) continue;
    const resolve = resolveWordLocals(call.args[1], aliases);
    if (!resolve) continue;
    const sat = matchWordSaturation(resolve(call.args[1]), vector, lane, wordStreamName, resolve);
    if (!sat) continue;
    const cursors = new Set([stream.dst, sat.a, sat.b]);
    if (cursors.size !== stream.cursors.length || stream.cursors.some(cursor => !cursors.has(cursor))) continue;
    const selected = schedule(sat);
    if (!selected) continue;
    const helper = `${prefix}SatStream${definitions.length}`;
    const equal = !halfwordScansOnly || !sat.unsigned && sat.bits === 16 ? scannedLoops : undefined;
    groupedSaturation(sat, helper, prefix, selected, false, stream.loop, definitions, equal);
    const complete = aliases.size > 0 || cursors.size === 2;
    const ordered = helper + "Ordered";
    if (complete) definitions.push(`
      function ${ordered}(dst: usize, src: usize, mix: usize, blocks: u32): u32 {
        const total = blocks;
        ${groupedSaturationPrefix(helper)}
        ${orderedSaturationLoop(sat, prefix)}
        return total;
      }
    `);
    result.push(wordStreamSetup(stream, [sat.a, sat.b], complete ? ordered : helper, statement, complete));
  }
  return result;
}

/** Use the same grouped saturation on counted indexed loops. The ordered
 * continuation captures both loads before any store, including on overlap. */
export function streamIndexedWordSaturation(fn: FunctionDeclaration, prefix: string,
  select: (sat: Saturation) => IndexedSaturationSchedule | UnsignedSaturationSchedule | undefined,
  vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined,
  definitions: string[], statement: (text: string) => Statement, scannedLoops?: Set<Statement>): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of wordIndexedStreams(fn, true, true, true, true)) {
    if (vector(stream.call) !== "store" || stream.call.typeArguments?.length) continue;
    const resolve = indexedWordLocals(stream);
    if (!resolve) continue;
    const sat = matchWordSaturation(resolve(stream.call.args[1]), vector, lane, stream.pointer, resolve);
    if (!sat) continue;
    const schedule = select(sat);
    if (!schedule) continue;
    const helper = `${prefix}IndexedSatStream${definitions.length}`;
    const ordered = `${helper}Ordered`;
    const grouped = schedule !== "ordered";
    if (grouped) groupedSaturation(sat, helper, prefix,
      schedule === "unsigned-word" || schedule === "unsigned-pair" ? schedule : "bound",
      schedule === "staged", stream.loop, definitions, scannedLoops);
    definitions.push(`
      function ${ordered}(dst: usize, src: usize, mix: usize, blocks: u32): void {
        ${grouped ? groupedSaturationPrefix(helper) : ""}
        ${orderedSaturationLoop(sat, prefix)}
      }
    `);
    result.push(wordIndexedSetup(stream, [sat.a, sat.b], helper, statement, ordered));
  }
  return result;
}
