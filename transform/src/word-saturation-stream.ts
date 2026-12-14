import type { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { wordStreamLoops, wordStreamSetup, type WordStreamSetup } from "./word-stream-loop.js";

export const saturationSchedules = ["pair", "quad", "carry", "always", "adaptive"] as const;
type Schedule = typeof saturationSchedules[number];
type LoopSchedule = Exclude<Schedule, "adaptive">;
export type Saturation = { a: string; b: string; subtract: boolean; bits: number };

function rawWord(a: string, b: string, subtract: boolean): string {
  return subtract ? `(${a} | top) - (${b} & ~top)` : `(${a} & ~top) + (${b} & ~top)`;
}

function saturationLoop(bits: number, subtract: boolean, prefix: string, width: number, schedule: LoopSchedule) {
  const prepare: string[] = [];
  const wrappedStores: string[] = [];
  const clampedStores: string[] = [];
  const flags: string[] = [];
  for (let word = 0; word < width * 2; ++word) {
    const offset = word * 8;
    const a = `a${word}`, b = `b${word}`, raw = `raw${word}`, signs = `signs${word}`;
    const wrapped = `w${word}`, overflow = `ov${word}`;
    const other = schedule === "carry" ? `(${b} ^ ${raw})` : signs;
    const flip = schedule === "carry" ? subtract : !subtract;
    prepare.push(
      `const ${a} = load<u64>(src, ${offset});`,
      `const ${b} = load<u64>(mix, ${offset});`,
      `const ${raw} = ${rawWord(a, b, subtract)};`,
      `const ${signs} = ${a} ^ ${b};`,
      `const ${wrapped} = ${raw} ^ (${subtract ? "~" : ""}${signs} & top);`,
      `const ${overflow} = (${a} ^ ${raw}) & ${flip ? "~" : ""}${other} & top;`,
    );
    flags.push(overflow);
    wrappedStores.push(`store<u64>(dst, ${wrapped}, ${offset});`);
    clampedStores.push(
      `store<u64>(dst, ${prefix}.clampSignedWord(${wrapped}, ${a}, ${overflow}, ${bits - 1}), ${offset});`,
    );
  }
  const stores = schedule === "always" ? clampedStores.join("\n") :
    `if ((${flags.join(" | ")}) == 0) {
      ${wrappedStores.join("\n")}
    } else {
      ${clampedStores.join("\n")}
    }`;
  return `while (dst != stop) {
        ${prepare.join("\n")}
        ${stores}
        dst += ${width * 16};
        src += ${width * 16};
        mix += ${width * 16};
      }`;
}

function streamBody(saturation: Saturation, helper: string, prefix: string, schedule: Schedule) {
  const { bits, subtract } = saturation;
  const width = schedule === "quad" ? 4 : 2;
  const top = bits === 8 ? "0x8080808080808080" : "0x8000800080008000";
  let loop: string;
  if (schedule === "adaptive" && bits === 16) {
    const overflow = (a: string, b: string) =>
      `(${a} ^ (${rawWord(a, b, subtract)})) & ${subtract ? "" : "~"}(${a} ^ ${b}) & top`;
    // Both paths compute the same clamped samples. The probe only selects
    // a loop and has no store or scratch effects.
    loop = `
      let clipped: u32 = 0;
      const stride = usize(blocks >> 2) << 4;
      // Sample complete vectors at quarters of the proven input spans.
      for (let i: usize = 0; i < 4; ++i) {
        const a = src + i * stride, b = mix + i * stride;
        const a0 = load<u64>(a), b0 = load<u64>(b);
        const a1 = load<u64>(a, 8), b1 = load<u64>(b, 8);
        clipped += u32(((${overflow("a0", "b0")}) | (${overflow("a1", "b1")})) != 0);
      }
      if (clipped >= 3) {
        ${saturationLoop(bits, subtract, prefix, width, "always")}
      } else {
        ${saturationLoop(bits, subtract, prefix, width, "pair")}
      }
      return done;`;
  } else {
    loop = `${saturationLoop(bits, subtract, prefix, width, schedule === "adaptive" ? "always" : schedule)}
      return done;`;
  }
  return `
    function ${helper}(dst: usize, src: usize, mix: usize, blocks: u32): u32 {
      // A full 4 GiB span would wrap the exclusive cursor back to its start.
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 16 || blocks >= 0x10000000) return 0;
      const span = u64(blocks) << 4;
      const limit = u64(memory.size()) << 16;
      const dstEnd = u64(dst) + span, srcEnd = u64(src) + span, mixEnd = u64(mix) + span;
      if (dstEnd > limit || srcEnd > limit || mixEnd > limit ||
          (dst > src && u64(dst) < srcEnd) || (dst > mix && u64(dst) < mixEnd)) return 0;
      const done = blocks & ${~(width - 1)};
      const stop = dst + (usize(done) << 4);
      const top: u64 = ${top};
      ${loop}
    }
  `;
}

/** Check spans once before interleaving independent loads and grouping overflow tests. */
export function streamWordSaturation(fn: FunctionDeclaration, prefix: string, schedule: (sat: Saturation) => Schedule,
  match: (store: CallExpression) => Saturation | undefined, definitions: string[],
  statement: (text: string) => Statement,
): WordStreamSetup[] {
  const result: WordStreamSetup[] = [];
  for (const stream of wordStreamLoops(fn, 3)) {
    const sat = match(stream.call);
    if (!sat || sat.a === sat.b || sat.a === stream.dst || sat.b === stream.dst ||
        !stream.cursors.includes(sat.a) || !stream.cursors.includes(sat.b)) continue;
    const helper = `${prefix}SatStream${definitions.length}`;
    definitions.push(streamBody(sat, helper, prefix, schedule(sat)));
    result.push(wordStreamSetup(stream, [sat.a, sat.b], helper, statement));
  }
  return result;
}
