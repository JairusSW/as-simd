import type { CallExpression, Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { simdTarget } from "./target.js";
import {
  indexedWordLocals, resolveWordLocals, wordIndexedSetup, wordIndexedStreams, wordStreamLoops, wordStreamSetup, type WordStreamSetup,
} from "./word-stream-loop.js";

export type WordWindow = {
  source: string;
  lane: string;
  laneBytes: number;
  tapStride: number;
  max: boolean;
  start: number;
  taps: number;
};

export type RowWordWindow = WordWindow & { rows: string[] };

export function qualifiedPairedWindow(window: WordWindow): boolean {
  return window.taps === 3 && window.lane === "u8" && window.start === 0 && window.tapStride === window.laneBytes;
}

export function selectedChannelWindow({ lane, start, tapStride, taps }: WordWindow): boolean {
  if (start || process.env["AS_SIMD_WORD_ARITHMETIC"] === "0" ||
      process.env["AS_SIMD_WORD_WINDOWS"] !== undefined ||
      process.env["AS_SIMD_WORD_STRIDED_WINDOWS"] !== undefined ||
      process.env["AS_SIMD_WORD_WINDOW_HALF_RANGE"] !== undefined) return false;
  const rgba = lane === "u8" && tapStride === 4;
  const rgba3 = rgba && taps === 3;
  const rgba5 = rgba && taps === 5;
  const stereo16 = lane === "i16" && tapStride === 4 && taps === 3;
  const stereo32 = lane === "i32" && tapStride === 8 && taps === 3;
  const target = simdTarget();
  const engine = process.env["AS_SIMD_ENGINE"];
  if (target === "arm64") {
    if (engine === "wago") return rgba3 || rgba5 || stereo16 || stereo32;
    if (engine === "jsc") return rgba5 || stereo16 || stereo32;
    return engine === "v8" && (rgba5 || stereo32);
  }
  if (target === "x64") {
    if (engine === "wago") return stereo16;
    if (engine === "jsc") return rgba3 || rgba5 || stereo32;
    return engine === "v8" && (rgba3 || rgba5 || stereo16 || stereo32);
  }
  return false;
}

type PairSchedule = "all" | "loads" | "v8" | "jsc";
const pairedMinimumBlocks = 4096;

function rollingSteps({ tapStride, taps }: WordWindow, combine: string,
  loadWord = (word: number) => `load<u64>(src, ${8 * word})`, outputWords = 2, slotPrefix = "w") {
  const sizes = [taps];
  while (sizes[0] > 1) sizes.unshift(Math.ceil(sizes[0] / 2));
  const levels = sizes.length - 1;
  const slot = (level: number, word: number) => `${slotPrefix}${level}_${word}`;
  const seed: string[] = [];
  const loop: string[] = [];
  const carry: string[] = [];
  for (let level = 0; level <= levels; ++level) {
    const saved = levels - level;
    for (let word = 0; word < saved + outputWords; ++word) {
      const output = slot(level, word);
      let value: string;
      if (level) {
        const bits = (sizes[level] - sizes[level - 1]) * tapStride * 8;
        const left = slot(level - 1, word), right = slot(level - 1, word + 1);
        const shifted = bits === 64 ? right : `((${left} >> ${bits}) | (${right} << ${64 - bits}))`;
        value = `${combine}(${left}, ${shifted})`;
      } else value = loadWord(word);
      if (word < saved) {
        seed.push(`let ${output} = ${value};`);
        carry.push(`${output} = ${slot(level, word + outputWords)};`);
      } else {
        loop.push(`const ${output} = ${value};`);
      }
    }
  }
  return { seed, loop, carry, lo: slot(levels, 0), hi: slot(levels, 1),
    levels,
    results: Array.from({ length: outputWords }, (_, word) => slot(levels, word)),
    inputWords: Array.from({ length: levels + outputWords }, (_, word) => slot(0, word)) };
}

function gradientStreamBody(window: RowWordWindow, helper: string, prefix: string, outputWords: number) {
  const { rows, lane, start, tapStride, taps } = window;
  const schedule = (width: number) => ({
    high: rollingSteps(window, `${prefix}.borrowExtremum<${lane}, bool, bool>`,
      word => `highColumn${word}`, width, "high"),
    low: rollingSteps(window, `${prefix}.borrowExtremum<${lane}, i32, bool>`,
      word => `lowColumn${word}`, width, "low"),
  });
  const { high, low } = schedule(outputWords);
  const ordered = schedule(2);
  const tail = Math.ceil(high.levels / 2);
  const group = outputWords / 2;
  const rowNames = rows.map((_, i) => `row${i}`);
  const halo = (taps - 1) * tapStride;
  const end = 16 + halo;
  const guards = rowNames.map((name, i) => `
    const first${i} = u64(${name}) + ${start};
    const end${i} = u64(${name}) + span + ${start + halo};
    fast = fast && end${i} <= limit && (u64(dst) <= first${i} || u64(dst) >= end${i});`).join("\n");
  function column(word: number, exact = false): string {
    const at = word * 8;
    const anchor = exact ? Math.min(at, end - 8) : at;
    const load = (row: string) => {
      if (exact && at >= end) return "u64(0)";
      const value = `load<u64>(${row}, ${start + anchor})`;
      return at === anchor ? value : `${value} >> ${(at - anchor) * 8}`;
    };
    const loads = rowNames.map((row, i) => `p${word}_${i}`);
    const statements = loads.map((name, i) => `const ${name} = ${load(rowNames[i])};`);
    const maxima: string[] = [], minima: string[] = [];
    for (let i = 0; i < loads.length; i += 2) {
      const a = loads[i], b = loads[i + 1];
      if (!b) {
        maxima.push(a);
        minima.push(a);
        continue;
      }
      const delta = `d${word}_${i}`;
      statements.push(`const ${delta} = ${prefix}.borrowExtremumDelta<${lane}, bool>(${a}, ${b});`);
      maxima.push(`(${a} ^ ${delta})`);
      minima.push(`(${b} ^ ${delta})`);
    }
    const fold = (values: string[], max: boolean) => values.reduce((a, b) =>
      `${prefix}.borrowExtremum<${lane}, ${max ? "bool" : "i32"}, bool>(${a}, ${b})`);
    statements.push(`const highColumn${word} = ${fold(maxima, true)};`, `const lowColumn${word} = ${fold(minima, false)};`);
    return statements.join("\n");
  }
  // Center signed lanes before subtracting. In either ordering the high
  // lane is at least the low lane, so even a whole-word subtract cannot borrow.
  const bias = lane.startsWith("i") ? ` ^ <u64>${windowTopBits(window)}` : "";
  const range = (hi: string, lo: string) => `(${hi}${bias}) - (${lo}${bias})`;
  const advance = (bytes: number) => `${rowNames.map(name => `${name} += ${bytes};`).join("\n")}\ndst += ${bytes};`;
  const stores = Array.from({ length: group }, (_, i) => {
    const word = i * 2;
    return `${prefix}.write(dst + ${i * 16}, ${range(high.results[word], low.results[word])},
      ${range(high.results[word + 1], low.results[word + 1])});`;
  }).join("\n");
  // The exact tail uses words anchored at or before the last eight
  // readable bytes. A failing load still traps before either half is stored.
  return `function ${helper}(dst: usize, ${rowNames.map(name => `${name}: usize`).join(", ")}, blocks: u32): u32 {
    const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
    let fast = blocks >= 16 && u64(dst) + span <= limit;
    ${guards}
    const done = fast ? (blocks - ${tail}) & ${-group} : 0;
    if (done) {
      const stop = dst + (usize(done) << 4);
      ${Array.from({ length: high.levels }, (_, i) => column(i)).join("\n")}
      ${high.seed.join("\n")}
      ${low.seed.join("\n")}
      while (dst != stop) {
        ${Array.from({ length: outputWords }, (_, i) => column(high.levels + i)).join("\n")}
        ${high.loop.join("\n")}
        ${low.loop.join("\n")}
        ${stores}
        ${high.carry.join("\n")}
        ${low.carry.join("\n")}
        ${advance(group * 16)}
      }
    }
    let remaining = blocks - done;
    while (remaining--) {
      ${Array.from({ length: high.levels + 2 }, (_, i) => column(i, true)).join("\n")}
      ${ordered.high.seed.join("\n")}
      ${ordered.low.seed.join("\n")}
      ${ordered.high.loop.join("\n")}
      ${ordered.low.loop.join("\n")}
      ${prefix}.write(dst, ${range(ordered.high.lo, ordered.low.lo)}, ${range(ordered.high.hi, ordered.low.hi)});
      ${advance(16)}
    }
    return blocks;
  }`;
}

function rowStreamBody(window: RowWordWindow, helper: string, prefix: string, balanced: boolean): string {
  const { rows, lane, laneBytes, max, start, taps } = window;
  const ordering = max ? "bool" : "i32";
  const combine = lane === "u8" ? `${prefix}.byteExtremum<${ordering}>` :
    `${prefix}.laneExtremum<${lane}, ${ordering}>`;
  const inputs = rows.map((_, i) => `row${i}`);
  const fold = (values: string[]): string => {
    const split = balanced ? Math.ceil(values.length / 2) : values.length - 1;
    return values.length === 1 ? values[0] :
      `${combine}(${fold(values.slice(0, split))}, ${fold(values.slice(split))})`;
  };
  const column = (offset: number) => fold(inputs.map(row => `load<u64>(${row}, ${offset})`));
  const { seed, loop, carry, lo, hi } = rollingSteps(window, combine, word =>
    column(start + 8 * word));
  const extra = (taps - 1) * laneBytes;
  const guards = inputs.map((name, i) => `
    const start${i} = u64(${name}) + ${start};
    const end${i} = start${i} + span + ${extra};
    fast = fast && end${i} <= limit && (u64(dst) <= start${i} || u64(dst) >= end${i});`).join("\n");
  const advance = inputs.map(name => `${name} += 16;`).join("\n");
  // Each original vector load contributes both words of a pure expression.
  // On private memory it is safe to rearrange those reads before the store.
  const exact = (word: number) => fold(Array.from({ length: taps }, (_, tap) =>
    column(start + 8 * word + tap * laneBytes)));
  return `
    function ${helper}(dst: usize, ${inputs.map(name => `${name}: usize`).join(", ")}, blocks: u32): u32 {
      const span = u64(blocks) << 4;
      const limit = u64(memory.size()) << 16;
      let fast = blocks >= 8 && u64(dst) + span <= limit;
      ${guards}
      let remaining = blocks;
      if (fast) {
        // Leave two vectors so the pipeline can read four words ahead.
        remaining = 2;
        const stop = dst + (usize(blocks - remaining) << 4);
        ${seed.join("\n")}
        while (dst != stop) {
          ${loop.join("\n")}
          ${prefix}.write(dst, ${lo}, ${hi});
          ${carry.join("\n")}
          ${advance}
          dst += 16;
        }
      }
      while (remaining--) {
        ${prefix}.write(dst, ${exact(0)}, ${exact(1)});
        ${advance}
        dst += 16;
      }
      return blocks;
    }
  `;
}

function pairedSteps({ lane, laneBytes, max }: WordWindow, prefix: string, combine: string, loadSingles: boolean) {
  const bits = laneBytes * 8;
  const directSingles = laneBytes < 4 && loadSingles;
  const pair = `${prefix}.adjacentLanePairs<${lane}, ${max ? "bool" : "i32"}>`;
  const even = laneBytes === 1 ? "0x00ff00ff00ff00ff" :
    laneBytes === 2 ? "0x0000ffff0000ffff" : "0x00000000ffffffff";
  const loop = [
    "const middle = load<u64>(src, 8);",
    "const next = load<u64>(src, 16);",
    `const middlePairs = ${pair}(middle);`,
    `const nextPairs = ${pair}(next);`,
  ];
  // An even output uses its own pair and the next even lane. An odd
  // output uses the following pair and its own odd lane.
  for (const [name, word, following, pairs, nextPairs] of [
    ["lo", "word", "middle", "pairs", "middlePairs"],
    ["hi", "middle", "next", "middlePairs", "nextPairs"],
  ]) {
    // The span guard covers the unaligned word at the same addresses.
    const joint = directSingles ? `load<u64>(src, ${(name === "hi" ? 8 : 0) + 2 * laneBytes})` :
      bits === 32 ? following : `((${word} >> ${2 * bits}) | (${following} << ${64 - 2 * bits}))`;
    const singles = `((${word} & ~<u64>${even}) | (${joint} & ${even}))`;
    const adjacent = `(${pairs} | (${pairs} >> ${bits}) | (${nextPairs} << ${64 - bits}))`;
    loop.push(`const ${name} = ${combine}(${singles}, ${adjacent});`);
  }
  return { seed: ["let word = load<u64>(src);", `let pairs = ${pair}(word);`], loop,
    carry: ["word = next;", "pairs = nextPairs;"], lo: "lo", hi: "hi" };
}

function wordExtremum({ lane, max }: WordWindow, prefix: string, borrow: string | undefined): string {
  const ordering = max ? "bool" : "i32";
  const operation = borrow ? `borrowExtremum<${lane}, ${ordering}, ${borrow}>` :
    lane === "u8" ? `byteExtremum<${ordering}>` : `laneExtremum<${lane}, ${ordering}>`;
  return `${prefix}.${operation}`;
}

function windowTopBits({ laneBytes }: WordWindow): string {
  const laneBits = BigInt(laneBytes * 8);
  const highBits = (((1n << 64n) - 1n) / ((1n << laneBits) - 1n)) << (laneBits - 1n);
  return `0x${highBits.toString(16)}`;
}

function channelPattern(word: string, bytes: number, highBits: string): string {
  if (bytes === 8) return "true";
  const shift = bytes * 8;
  return `((${word} ^ (${word} >> ${shift})) & (${highBits} >> ${shift})) == 0`;
}

function channelDifferences(words: readonly string[], reference: string): string {
  return words.map(word => `(${word} ^ ${reference})`).join(" | ");
}

function halfRangeLoop(window: WordWindow, prefix: string, combine: string, channelBytes = 0): string {
  const narrow = `${prefix}.halfRangeExtremum<${window.lane}, ${window.max ? "bool" : "i32"}>`;
  const full = rollingSteps(window, combine, undefined, 4);
  const half = rollingSteps(window, narrow, undefined, 4);
  // All four output words share a single proof. The carried raw words
  // include every input used to construct the saved intermediate values.
  const advance = (steps: typeof full) => `
    ${steps.loop.slice(4).join("\n")}
    ${prefix}.write(dst, ${steps.results[0]}, ${steps.results[1]});
    ${prefix}.write(dst + 16, ${steps.results[2]}, ${steps.results[3]});
    ${steps.carry.join("\n")}`;
  const first = full.inputWords[0];
  // The same channel occurs at offsets separated by tapStride. A periodic
  // sign mask in the first word and the same signs in all other words
  // prove matching high bits for every comparison in the tile.
  const inRange = channelBytes ?
    `${channelPattern(first, channelBytes, "highBits")} &&
          ((${channelDifferences(full.inputWords.slice(1), first)}) & highBits) == 0` :
    `((${full.inputWords.join(" | ")}) & highBits) == 0 ||
          ((${full.inputWords.join(" & ")}) & highBits) == highBits`;
  return `
    ${full.seed.join("\n")}
    const highBits: u64 = ${windowTopBits(window)};
    while (dst != stop) {
      ${full.loop.slice(0, 4).join("\n")}
      if (${inRange}) {
        ${advance(half)}
      } else {
        ${advance(full)}
      }
      src += 32;
      dst += 32;
    }`;
}

function verifiedBandLoop(window: WordWindow, prefix: string, combine: string, blocks: number, channelBytes = 0): string {
  const full = rollingSteps(window, combine, undefined, 4);
  const narrow = `${prefix}.halfRangeExtremum<${window.lane}, ${window.max ? "bool" : "i32"}>`;
  const half = rollingSteps(window, narrow, undefined, 4);
  function run(steps: typeof full): string {
    return `${steps.seed.join("\n")}
      while (dst != bandStop) {
        ${steps.loop.join("\n")}
        ${prefix}.write(dst, ${steps.results[0]}, ${steps.results[1]});
        ${prefix}.write(dst + 16, ${steps.results[2]}, ${steps.results[3]});
        ${steps.carry.join("\n")}
        src += 32;
        dst += 32;
      }`;
  }
  const halo = Array.from({ length: full.levels }, (_, word) => `load<u64>(end, ${8 * word})`);
  const flags = channelBytes ? channelDifferences(["a", "b", "c", "d"], "top") : "top == 0 ? a | b | c | d : a & b & c & d";
  const haloFlags = channelBytes ? channelDifferences(halo, "top") : `top == 0 ? ${halo.join(" | ")} : ${halo.join(" & ")}`;
  const expected = channelBytes ? "0" : "top";
  // The proof covers the carried input words past the band's final store.
  // The enclosing span guard allows these reads before any output writes.
  return `
    const highBits: u64 = ${windowTopBits(window)};
    while (dst != stop) {
      const bytes = min<usize>(stop - dst, ${blocks * 16});
      const bandStop = dst + bytes;
      const end = src + bytes;
      const top = load<u64>(src) & highBits;
      let uniform = ${channelBytes ? channelPattern("top", channelBytes, "highBits") : "top == 0 || top == highBits"};
      if (uniform) {
        let at = src;
        while (at != end) {
          const a = load<u64>(at), b = load<u64>(at, 8);
          const c = load<u64>(at, 16), d = load<u64>(at, 24);
          const flags = ${flags};
          if ((flags & highBits) != ${expected}) { uniform = false; break; }
          at += 32;
        }
        if (uniform) {
          const flags = ${haloFlags};
          uniform = (flags & highBits) == ${expected};
        }
      }
      if (uniform) { ${run(half)} } else { ${run(full)} }
    }`;
}

function streamBody(window: WordWindow, helper: string, prefix: string, borrow: string | undefined, paired?: PairSchedule,
  tunedHalfRange = false): string {
  const { laneBytes, tapStride, start, taps } = window;
  const combine = wordExtremum(window, prefix, borrow);
  function run({ seed, loop, carry, lo, hi }: ReturnType<typeof pairedSteps>): string {
    return `${seed.join("\n")}
      while (dst != stop) {
        ${loop.join("\n")}
        ${prefix}.write(dst, ${lo}, ${hi});
        ${carry.join("\n")}
        src += 16;
        dst += 16;
      }`;
  }
  const usePairs = paired === "all" ? taps === 3 && laneBytes <= 4 && tapStride === laneBytes : paired !== undefined && qualifiedPairedWindow(window);
  const directSingles = process.env["AS_SIMD_WORD_WINDOW_PAIR_LOADS"];
  const loadSingles = directSingles === undefined ? paired === "loads" : directSingles === "1";
  const rolling = () => run(rollingSteps(window, combine));
  const loop = usePairs ? run(pairedSteps(window, prefix, combine, loadSingles)) : rolling();
  const previous = usePairs && paired === "v8"
    ? `if (blocks >= ${pairedMinimumBlocks}) {
      ${loop}
    } else {
      ${rolling()}
    }` : loop;
  const mode = process.env["AS_SIMD_WORD_WINDOW_HALF_RANGE"] ?? (selectedChannelWindow(window) ? "channels-sample" :
    tunedHalfRange && start === 0 && tapStride === laneBytes &&
    ((taps === 5 && window.lane === "u8" && !window.max) ||
     (taps === 7 && (window.lane === "u8" || window.lane === "i16") && window.max)) ? "sample" : undefined);
  const band = /^(?:band)(16|64)$/.exec(mode ?? "");
  const channelBytes = tapStride > laneBytes && 8 % tapStride === 0 && mode?.startsWith("channels") ? tapStride : 0;
  const channelBand = channelBytes ? /^channels(16|64)$/.exec(mode ?? "") : null;
  const channelSample = channelBytes !== 0 && mode === "channels-sample";
  const bandSize = band?.[1] ?? channelBand?.[1];
  const sampled = mode === "sample" || bandSize !== undefined || channelSample;
  const halfRange = mode === "tile" || sampled || channelBytes !== 0 && mode === "channels";
  const probeRange = channelBytes
    ? `${channelPattern("a", channelBytes, "top")} && ((a ^ b) & top) == 0`
    : "((a | b) & top) == 0 || ((a & b) & top) == top";
  const probe = sampled ? `
    let narrowCount: u32 = 0;
    const stride = usize(blocks >> 2) << 4;
    for (let probe: usize = 0; probe < 4; ++probe) {
      const at = src + probe * stride;
      const a = load<u64>(at), b = load<u64>(at, 8);
      const top: u64 = ${windowTopBits(window)};
      narrowCount += u32(${probeRange});
    }
    const tiled = narrowCount >= 2;
  ` : "const tiled = true;";
  const dispatch = halfRange ? `if (tiled) {
      ${bandSize ? verifiedBandLoop(window, prefix, combine, Number(bandSize), channelBytes) : halfRangeLoop(window, prefix, combine, channelBytes)}
    } ${sampled ? `else { ${previous} }` : ""}` : previous;
  const minimum = channelSample ? 64 : usePairs && paired === "jsc" ? pairedMinimumBlocks : 8;
  // Leave two original vectors for the tail. Four reduction levels need
  // at most four words of read-ahead beyond the last fast store.
  return `
    function ${helper}(dst: usize, src: usize, blocks: u32): u32 {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < ${minimum}) return 0;
      const span = u64(blocks) << 4;
      const srcStart = u64(src) + ${start};
      const srcEnd = srcStart + span + ${(taps - 1) * tapStride};
      const limit = u64(memory.size()) << 16;
      if (srcEnd > limit || u64(dst) + span > limit ||
          (u64(dst) > srcStart && u64(dst) < srcEnd)) return 0;
      src = usize(srcStart);
      ${halfRange ? probe : ""}
      const blocksDone = ${halfRange ? "(blocks - 2) & (tiled ? ~u32(1) : ~u32(0))" : "blocks - 2"};
      const stop = dst + (usize(blocksDone) << 4);
      ${dispatch}
      return blocksDone;
    }
  `;
}

function orderedWindowBody(window: WordWindow, helper: string, prefix: string, borrow: string | undefined,
  counted = false): string {
  const { tapStride, start, taps } = window;
  const end = 16 + (taps - 1) * tapStride;
  // Anchor the final word at the exact end of the original reads. Lanes
  // beyond that end cannot contribute to either output word.
  const { seed, loop, lo, hi } = rollingSteps(window, wordExtremum(window, prefix, borrow), word => {
    const at = word * 8;
    if (at >= end) return "0";
    const offset = Math.min(at, end - 8);
    const load = `load<u64>(src, ${start + offset})`;
    return at === offset ? load : `${load} >> ${(at - offset) * 8}`;
  });
  // Read both halves before write checks the high destination word first.
  return `
    function ${helper}Ordered(dst: usize, src: usize, blocks: u32): ${counted ? "u32" : "void"} {
      let done = ${helper}(dst, src, blocks);
      const advance = usize(done) << 4;
      src += advance;
      dst += advance;
      for (; done < blocks; ++done) {
        ${seed.join("\n")}
        ${loop.join("\n")}
        ${prefix}.write(dst, ${lo}, ${hi});
        src += 16;
        dst += 16;
      }
      ${counted ? "return blocks;" : ""}
    }
  `;
}

/** Carry intermediate extrema between pairs of output words. */
export function streamWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined,
  match: (call: CallExpression, resolve: (expr: Expression) => Expression) => WordWindow | undefined, definitions: string[],
  statement: (text: string) => Statement, paired?: PairSchedule, tunedHalfRange = false, ordered = false,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  const streams = wordStreamLoops(fn, 2, ordered, ordered);
  if (ordered) streams.push(...wordStreamLoops(fn, 3, true, true));
  for (const stream of streams) {
    const resolve = resolveWordLocals(stream.call.args[1], stream.aliases);
    if (!resolve) continue;
    const window = match(stream.call, resolve);
    if (!window || window.source === stream.dst || !stream.cursors.includes(window.source) ||
        Math.floor(window.taps / 2) * window.tapStride > 8) continue;
    const complete = ordered && qualifiedPairedWindow(window);
    if ((stream.aliases.size || stream.cursors.length === 3) && !complete) continue;
    const helper = `${prefix}Window${definitions.length}`;
    definitions.push(streamBody(window, helper, prefix, borrow, paired, tunedHalfRange));
    if (complete) definitions.push(orderedWindowBody(window, helper, prefix, borrow, true));
    result.push(wordStreamSetup(stream, [window.source], complete ? helper + "Ordered" : helper, statement, complete));
  }
  return result;
}

export function streamIndexedWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined,
  match: (call: CallExpression, resolve: (expr: Expression) => Expression,
    pointer: (expr: Expression) => string | undefined) => WordWindow | undefined,
  definitions: string[], statement: (text: string) => Statement, paired?: PairSchedule, ordered = false, indexedPairs = false,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of wordIndexedStreams(fn, true, indexedPairs, indexedPairs, indexedPairs)) {
    const resolve = indexedWordLocals(stream);
    if (!resolve) continue;
    const window = match(stream.call, resolve, stream.pointer);
    if (!window || window.source === stream.dst || Math.floor(window.taps / 2) * window.tapStride > 8) continue;
    const helper = `${prefix}Window${definitions.length}`;
    definitions.push(streamBody(window, helper, prefix, borrow, paired));
    if (ordered) definitions.push(orderedWindowBody(window, helper, prefix, borrow));
    result.push(wordIndexedSetup(stream, [window.source], helper, statement, ordered ? helper + "Ordered" : undefined));
  }
  return result;
}

export function streamRowWordWindows(fn: FunctionDeclaration, prefix: string, balanced: boolean,
  match: (call: CallExpression, aliases: ReadonlyMap<string, Expression>) => RowWordWindow | undefined, definitions: string[],
  statement: (text: string) => Statement,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const rowCount of [2, 3, 4, 5]) for (const stream of wordStreamLoops(fn, rowCount + 1, true)) {
    const window = match(stream.call, stream.aliases);
    if (!window || window.rows.length !== rowCount || window.rows.includes(stream.dst) ||
        !window.rows.every(row => stream.cursors.includes(row)) ||
        Math.floor(window.taps / 2) * window.laneBytes > 8) continue;
    const helper = `${prefix}RowWindow${definitions.length}`;
    definitions.push(rowStreamBody(window, helper, prefix, balanced));
    result.push(wordStreamSetup(stream, window.rows, helper, statement, true));
  }
  return result;
}

export function streamWordGradients(fn: FunctionDeclaration, prefix: string, outputWords: number,
  match: (call: CallExpression, aliases: ReadonlyMap<string, Expression>) => RowWordWindow | undefined,
  definitions: string[], statement: (text: string) => Statement): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const rowCount of [1, 2, 3, 4, 5]) for (const stream of wordStreamLoops(fn, rowCount + 1, true, true)) {
    const window = match(stream.call, stream.aliases);
    if (!window || window.rows.length !== rowCount || window.rows.includes(stream.dst) ||
        !window.rows.every(row => stream.cursors.includes(row)) ||
        Math.floor(window.taps / 2) * window.tapStride > 8) continue;
    const helper = `${prefix}GradientStream${definitions.length}`;
    definitions.push(gradientStreamBody(window, helper, prefix, outputWords));
    result.push(wordStreamSetup(stream, window.rows, helper, statement, true));
  }
  return result;
}
