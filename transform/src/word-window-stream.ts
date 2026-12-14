import type { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { wordStreamLoops, wordStreamSetup, type WordStreamSetup } from "./word-stream-loop.js";

export type WordWindow = {
  source: string;
  lane: string;
  laneBytes: number;
  max: boolean;
  start: number;
  taps: number;
};

function rollingSteps({ laneBytes, taps }: WordWindow, combine: string) {
  const sizes = [taps];
  while (sizes[0] > 1) sizes.unshift(Math.ceil(sizes[0] / 2));
  const levels = sizes.length - 1;
  const slot = (level: number, word: number) => `w${level}_${word}`;
  const seed: string[] = [];
  const loop: string[] = [];
  const carry: string[] = [];
  for (let level = 0; level <= levels; ++level) {
    const saved = levels - level;
    for (let word = 0; word < saved + 2; ++word) {
      const output = slot(level, word);
      let value = `load<u64>(src, ${8 * word})`;
      if (level) {
        const bits = (sizes[level] - sizes[level - 1]) * laneBytes * 8;
        const left = slot(level - 1, word), right = slot(level - 1, word + 1);
        const shifted = bits === 64 ? right : `((${left} >> ${bits}) | (${right} << ${64 - bits}))`;
        value = `${combine}(${left}, ${shifted})`;
      }
      if (word < saved) {
        seed.push(`let ${output} = ${value};`);
        carry.push(`${output} = ${slot(level, word + 2)};`);
      } else {
        loop.push(`const ${output} = ${value};`);
      }
    }
  }
  return { seed, loop, carry, lo: slot(levels, 0), hi: slot(levels, 1) };
}

function pairedSteps({ lane, laneBytes, max }: WordWindow, prefix: string, combine: string) {
  const bits = laneBytes * 8;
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
    const joint = bits === 32 ? following : `((${word} >> ${2 * bits}) | (${following} << ${64 - 2 * bits}))`;
    const singles = `((${word} & ~<u64>${even}) | (${joint} & ${even}))`;
    const adjacent = `(${pairs} | (${pairs} >> ${bits}) | (${nextPairs} << ${64 - bits}))`;
    loop.push(`const ${name} = ${combine}(${singles}, ${adjacent});`);
  }
  return { seed: ["let word = load<u64>(src);", `let pairs = ${pair}(word);`], loop,
    carry: ["word = next;", "pairs = nextPairs;"], lo: "lo", hi: "hi" };
}

/** Carry intermediate extrema between pairs of output words. */
function streamBody(window: WordWindow, helper: string, prefix: string, borrow: string | undefined, paired: boolean): string {
  const { lane, laneBytes, max, start, taps } = window;
  const ordering = max ? "bool" : "i32";
  const operation = borrow ? `borrowExtremum<${lane}, ${ordering}, ${borrow}>` :
    lane === "u8" ? `byteExtremum<${ordering}>` : `laneExtremum<${lane}, ${ordering}>`;
  const combine = `${prefix}.${operation}`;
  const { seed, loop, carry, lo, hi } = paired && taps === 3 && laneBytes <= 4
    ? pairedSteps(window, prefix, combine) : rollingSteps(window, combine);
  // Leave two original vectors for the tail. Four reduction levels need
  // at most four words of read-ahead beyond the last fast store.
  return `
    function ${helper}(dst: usize, src: usize, blocks: u32): u32 {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 8) return 0;
      const span = u64(blocks) << 4;
      const srcStart = u64(src) + ${start};
      const srcEnd = srcStart + span + ${(taps - 1) * laneBytes};
      const limit = u64(memory.size()) << 16;
      if (srcEnd > limit || u64(dst) + span > limit ||
          (u64(dst) > srcStart && u64(dst) < srcEnd)) return 0;
      src = usize(srcStart);
      const blocksDone = blocks - 2;
      const stop = dst + (usize(blocksDone) << 4);
      ${seed.join("\n")}
      while (dst != stop) {
        ${loop.join("\n")}
        ${prefix}.write(dst, ${lo}, ${hi});
        ${carry.join("\n")}
        src += 16;
        dst += 16;
      }
      return blocksDone;
    }
  `;
}

export function streamWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined,
  match: (call: CallExpression) => WordWindow | undefined, definitions: string[],
  statement: (text: string) => Statement, paired = false,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of wordStreamLoops(fn, 2)) {
    const window = match(stream.call);
    if (!window || window.source === stream.dst || !stream.cursors.includes(window.source) ||
        Math.floor(window.taps / 2) * window.laneBytes > 8) continue;
    const helper = `${prefix}Window${definitions.length}`;
    definitions.push(streamBody(window, helper, prefix, borrow, paired));
    result.push(wordStreamSetup(stream, [window.source], helper, statement));
  }
  return result;
}
