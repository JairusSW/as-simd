import { CallExpression } from "assemblyscript/dist/assemblyscript.js";
import { emitWordCursorLoop, indexedWordLocals, wordCursorLayout, wordIndexedSetup, wordIndexedStreams, wordStreamLoops, wordStreamSetup, } from "./word-stream-loop.js";
export const saturationSchedules = ["pair", "quad", "carry", "always", "adaptive", "vector", "bound", "hybrid", "mantissa", "wago-adaptive"];
export function matchWordSaturation(value, vector, lane, pointer, resolve) {
    if (!(value instanceof CallExpression) || value.args.length !== 2)
        return;
    const method = /^(add|sub)_sat<i(8|16)>$/.exec(lane(value) ?? "");
    if (!method)
        return;
    const [a, b] = value.args.map(resolve).map(expr => expr instanceof CallExpression && vector(expr) === "load" &&
        !expr.typeArguments?.length && expr.args.length === 1 ? pointer(expr.args[0]) : undefined);
    return a !== undefined && b !== undefined && a !== b
        ? { a, b, subtract: method[1] === "sub", bits: Number(method[2]) } : undefined;
}
function rawWord(a, b, subtract) {
    return subtract ? `(${a} | top) - (${b} & ~top)` : `(${a} & ~top) + (${b} & ~top)`;
}
function saturationLoop(bits, subtract, prefix, width, schedule, stageWords) {
    return emitWordCursorLoop(["dst", "src", "mix"], width, wordCursorLayout(bits === 16 && !subtract), ([dst, src, mix]) => {
        const prepare = [];
        const wrappedStores = [];
        const clampedStores = [];
        const flags = [];
        const body = [];
        const flush = () => {
            body.push(...prepare);
            if (schedule === "always" || schedule === "bound" || schedule === "hybrid" || schedule === "mantissa") {
                body.push(...clampedStores);
            }
            else {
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
                const left = `(${a} ${subtract ? "| top" : "& ~top"})`;
                const right = `(${b} & ~top)`;
                const mask = "<u64>0x0000ffffffffffff";
                const operation = subtract ? "-" : "+";
                if (schedule === "mantissa") {
                    const x = `reinterpret<f64>(0x4330000000000000 | (${left} & ${mask}))`;
                    const y = `reinterpret<f64>(0x4320000000000000 | ((${right} & ${mask}) << 1))`;
                    const low = `(reinterpret<u64>(${x} ${operation} ${y})${subtract ? " >> 1" : ""}) & ${mask}`;
                    rawSum = `((${low}) | ((${left} & ~${mask}) ${operation} (${right} & ~${mask})))`;
                }
                else {
                    const low = `u64(f64(${left} & ${mask}) ${operation} f64(${right} & ${mask}))`;
                    rawSum = `(${low} | ((${rawSum}) & ~${mask}))`;
                }
            }
            prepare.push(`const ${a} = load<u64>(${src}, ${offset});`, `const ${b} = load<u64>(${mix}, ${offset});`, `const ${raw} = ${rawSum};`, `const ${signs} = ${a} ^ ${b};`, `const ${wrapped} = ${raw} ^ (${subtract ? "~" : ""}${signs} & top);`, `const ${overflow} = (${a} ^ ${raw}) & ${flip ? "~" : ""}${other} & top;`);
            flags.push(overflow);
            wrappedStores.push(`store<u64>(${dst}, ${wrapped}, ${offset});`);
            const clamp = schedule === "bound"
                ? `((${wrapped} & ~((${overflow} << 1) - (${overflow} >> ${bits - 1}))) | (${overflow} - ((${overflow} & ~${a}) >> ${bits - 1})))`
                : `${prefix}.clampSignedWord(${wrapped}, ${a}, ${overflow}, ${bits - 1})`;
            clampedStores.push(`store<u64>(${dst}, ${clamp}, ${offset});`);
            if (stageWords || schedule === "vector" && word % 2 === 1)
                flush();
        }
        if (prepare.length)
            flush();
        return body.join("\n");
    });
}
export function wordSaturationBody(saturation, helper, prefix, schedule, stageWords = false, equal = "") {
    const { bits, subtract } = saturation;
    const width = stageWords ? 1 : schedule === "quad" ? 4 : 2;
    const top = bits === 8 ? "0x8080808080808080" : "0x8000800080008000";
    const wago = schedule === "wago-adaptive";
    let loop;
    if ((schedule === "adaptive" || wago) && bits === 16) {
        const overflow = (a, b) => `(${a} ^ (${rawWord(a, b, subtract)})) & ${subtract ? "" : "~"}(${a} ^ ${b}) & top`;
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
        ${saturationLoop(bits, subtract, prefix, width, wago && !subtract ? "bound" : "always", stageWords)}
      } else {
        ${saturationLoop(bits, subtract, prefix, width, wago && subtract ? "vector" : "pair", stageWords)}
      }
      return done;`;
    }
    else {
        loop = `${saturationLoop(bits, subtract, prefix, width, schedule === "adaptive" || wago ? "always" : schedule, stageWords)}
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
      const stop = dst + (usize(done) << 4);
      const top: u64 = ${top};
      ${loop}
    }
  `;
}
export function streamWordSaturation(fn, prefix, schedule, match, definitions, statement) {
    const result = [];
    for (const stream of wordStreamLoops(fn, 3)) {
        const sat = match(stream.call);
        if (!sat || sat.a === sat.b || sat.a === stream.dst || sat.b === stream.dst ||
            !stream.cursors.includes(sat.a) || !stream.cursors.includes(sat.b))
            continue;
        const selected = schedule(sat);
        if (!selected)
            continue;
        const helper = `${prefix}SatStream${definitions.length}`;
        definitions.push(wordSaturationBody(sat, helper, prefix, selected));
        result.push(wordStreamSetup(stream, [sat.a, sat.b], helper, statement));
    }
    return result;
}
export function streamIndexedWordSaturation(fn, prefix, select, vector, lane, definitions, statement) {
    const result = [];
    for (const stream of wordIndexedStreams(fn, true, true, true, true)) {
        if (vector(stream.call) !== "store" || stream.call.typeArguments?.length)
            continue;
        const resolve = indexedWordLocals(stream);
        if (!resolve)
            continue;
        const sat = matchWordSaturation(resolve(stream.call.args[1]), vector, lane, stream.pointer, resolve);
        if (!sat)
            continue;
        const schedule = select(sat);
        if (!schedule)
            continue;
        const helper = `${prefix}IndexedSatStream${definitions.length}`;
        const ordered = `${helper}Ordered`;
        const grouped = schedule !== "ordered";
        if (grouped)
            definitions.push(wordSaturationBody(sat, helper, prefix, "bound", schedule === "staged"));
        const type = `i${sat.bits}, ${sat.subtract ? "bool" : "i32"}`;
        definitions.push(`
      function ${ordered}(dst: usize, src: usize, mix: usize, blocks: u32): void {
        ${grouped ? `const done = ${helper}(dst, src, mix, blocks);
          const span = usize(done) << 4;
          dst += span;
          src += span;
          mix += span;
          blocks -= done;` : ""}
        while (blocks--) {
          const a0 = load<u64>(src), a1 = load<u64>(src, 8);
          const b0 = load<u64>(mix), b1 = load<u64>(mix, 8);
          store<u64>(dst, ${prefix}.splitSignedSaturationWord<${type}>(a1, b1), 8);
          store<u64>(dst, ${prefix}.splitSignedSaturationWord<${type}>(a0, b0));
          dst += 16;
          src += 16;
          mix += 16;
        }
      }
    `);
        result.push(wordIndexedSetup(stream, [sat.a, sat.b], helper, statement, ordered));
    }
    return result;
}
