import { wordStreamLoops, wordStreamSetup } from "./word-stream-loop.js";
function streamBody(window, helper, prefix, borrow) {
    const { lane, laneBytes, max, start, taps } = window;
    const ordering = max ? "bool" : "i32";
    const combine = borrow ? `borrowExtremum<${lane}, ${ordering}, ${borrow}>` :
        lane === "u8" ? `byteExtremum<${ordering}>` : `laneExtremum<${lane}, ${ordering}>`;
    const sizes = [taps];
    while (sizes[0] > 1)
        sizes.unshift(Math.ceil(sizes[0] / 2));
    const levels = sizes.length - 1;
    const slot = (level, word) => `w${level}_${word}`;
    const seed = [];
    const loop = [];
    const carry = [];
    for (let level = 0; level <= levels; ++level) {
        const saved = levels - level;
        for (let word = 0; word < saved + 2; ++word) {
            const output = slot(level, word);
            let value = `load<u64>(src, ${8 * word})`;
            if (level) {
                const bits = (sizes[level] - sizes[level - 1]) * laneBytes * 8;
                const left = slot(level - 1, word), right = slot(level - 1, word + 1);
                const shifted = bits === 64 ? right : `((${left} >> ${bits}) | (${right} << ${64 - bits}))`;
                value = `${prefix}.${combine}(${left}, ${shifted})`;
            }
            if (word < saved) {
                seed.push(`let ${output} = ${value};`);
                carry.push(`${output} = ${slot(level, word + 2)};`);
            }
            else {
                loop.push(`const ${output} = ${value};`);
            }
        }
    }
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
        ${prefix}.write(dst, ${slot(levels, 0)}, ${slot(levels, 1)});
        ${carry.join("\n")}
        src += 16;
        dst += 16;
      }
      return blocksDone;
    }
  `;
}
export function streamWordWindows(fn, prefix, borrow, match, definitions, statement) {
    const result = [];
    for (const stream of wordStreamLoops(fn, 2)) {
        const window = match(stream.call);
        if (!window || window.source === stream.dst || !stream.cursors.includes(window.source) ||
            Math.floor(window.taps / 2) * window.laneBytes > 8)
            continue;
        const helper = `${prefix}Window${definitions.length}`;
        definitions.push(streamBody(window, helper, prefix, borrow));
        result.push(wordStreamSetup(stream, [window.source], helper, statement));
    }
    return result;
}
