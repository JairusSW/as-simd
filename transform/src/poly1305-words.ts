import {
  BlockStatement, FunctionDeclaration, Parser, Source,
  SourceKind, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";

import { matchingChainSafeSources } from "./chainsafe-source.js";

export const poly1305Digest = "2a2f477fa93d8e0067cc539cbcdab70d31b6aa395ffcb4b141e3acec805e9dbf";

const limbs = [0, 1, 2, 3, 4];

function limbProduct(i: number, left: string, right: string, weighted: string, factorWrap: boolean): string {
  const direct = limbs.slice(0, i + 1).map(j => `${left}${j} * ${right}${i - j}`).join(" + ");
  const wrapped = limbs.slice(i + 1).map(j => `${left}${j} * ${factorWrap ? right : weighted}${i + 5 - j}`).join(" + ");
  return direct + (wrapped ? (factorWrap ? ` + (${wrapped}) * 5` : " + " + wrapped) : "");
}

/** Reduce products modulo 2^130 - 5, leaving the carry in limb 1. */
function carryProducts(): string[] {
  return [
    ...limbs.slice(0, -1).map(i => `d${i + 1} += d${i} >> 26; h${i} = d${i} & mask;`),
    "h4 = d4 & mask;",
    "h0 += (d4 >> 26) * 5;",
    "h1 += h0 >> 26;",
    "h0 &= mask;",
  ];
}

export function poly1305Schedule(factorWrap: boolean, pairBlocks = false) {
  const pair = (name: string, ptr: string, limb: number) => `
    const ${name}Pair${limb} = load<u32>(${ptr}, ${4 * limb});
    ${name === "h" ? "let" : "const"} ${name}${limb} = u64(${name}Pair${limb} & 0xffff) +
      u64((${name}Pair${limb} & 0xffff0000) >> 3);`;

  // For radix 2^26, a product at limb 5 wraps with weight 5 modulo 2^130 - 5.
  // The clamped key and the one carry limb keep all five-product sums below 2^60.
  const load = [
    "const mask: u64 = 0x3ffffff;",
    ...limbs.map(i => pair("h", "_h", i)),
    ...limbs.map(i => pair("r", "_r", i)),
    ...(factorWrap ? [] : limbs.slice(1).map(i => `const q${i} = r${i} * 5;`)),
  ];
  const absorb = [
    "const lo = load<u64>(ptr);",
    "const hi = load<u64>(ptr, 8);",
    "h0 += lo & mask;",
    "h1 += (lo >> 26) & mask;",
    "h2 += ((lo >> 52) | (hi << 12)) & mask;",
    "h3 += (hi >> 14) & mask;",
    "h4 += (hi >> 40) | high;",
  ];
  const step = [
    ...absorb,
    ...limbs.map(i => `let d${i} = ${limbProduct(i, "h", "r", "q", factorWrap)};`),
    ...carryProducts(),
    "ptr += 16;",
  ];
  // Convert back to ten 13-bit limbs with only limb 1 allowed an extra carry.
  const save = [
    ...limbs.slice(1, -1).map(i => `h${i + 1} += h${i} >> 26; h${i} &= mask;`),
    "h0 += (h4 >> 26) * 5;",
    "h4 &= mask;",
    ...limbs.map(i => `store<u32>(_h, u32(h${i} & 0x1fff) | (u32(h${i} >> 13) << 16), ${4 * i});`),
  ];
  const pairStep: string[] = [];
  if (pairBlocks) {
    // Compute r² in the same radix as r. The local h limbs in the block
    // are scratch variables. The message accumulator retains its old value.
    load.push(...limbs.map(i => `let s${i}: u64;`), "{",
      ...limbs.map(i => `let h${i}: u64;`),
      ...limbs.map(i => `let d${i} = ${limbProduct(i, "r", "r", "q", factorWrap)};`),
      ...carryProducts(),
      ...limbs.map(i => `s${i} = h${i};`), "}",
      ...(factorWrap ? [] : limbs.slice(1).map(i => `const t${i} = s${i} * 5;`)));

    // ((h + first) * r + second) * r = (h + first) * r² + second * r.
    // The second message block uses the same high bit as the first. Even
    // allowing a carry in h1 or s1, each ten-product sum is below 2^60.
    pairStep.push(...absorb,
      "const secondLo = load<u64>(ptr, 16);",
      "const secondHi = load<u64>(ptr, 24);",
      "const m0 = secondLo & mask;",
      "const m1 = (secondLo >> 26) & mask;",
      "const m2 = ((secondLo >> 52) | (secondHi << 12)) & mask;",
      "const m3 = (secondHi >> 14) & mask;",
      "const m4 = (secondHi >> 40) | high;",
      ...limbs.map(i => `let d${i} = (${limbProduct(i, "h", "s", "t", factorWrap)}) + (${limbProduct(i, "m", "r", "q", factorWrap)});`),
      ...carryProducts(),
      "ptr += 32;");
  }
  return { load, step, pairStep, save };
}

function packedBlocks(factorWrap: boolean, pairMinimum: number): string {
  const { load, step, pairStep, save } = poly1305Schedule(factorWrap, pairMinimum > 0);
  const paired = pairMinimum ? `
    for (let i: u32 = 0; i < (blocks & ~u32(1)); i += 2) {
      ${pairStep.join("\n")}
    }
    if ((blocks & 1) != 0) {
      ${step.join("\n")}
    }` : `
    for (let i: u32 = 0; i < blocks; ++i) {
      ${step.join("\n")}
    }`;
  return `
function __asSimdPoly1305Words(): void {
  if (!_finished && m == poly1305InputPtr && bytes >= ${pairMinimum || 32} &&
      u64(mpos) + bytes <= u64(POLY1305_INPUT_LENGTH) &&
      u64(m) + mpos + bytes <= (u64(memory.size()) << 16)) {
    const mask: u64 = 0x3ffffff;
    const high: u64 = _fin ? 0 : 1 << 24;
    ${load.slice(1).join("\n")}
    let ptr = m + mpos;
    const blocks = bytes >> 4;
    ${paired}
    ${save.join("\n")}
    return;
  }
}
`;
}

export function packPoly1305Words(parser: Parser, factorWrap: boolean, pairMinimum = 0): number {
  let changed = 0;
  for (const source of matchingChainSafeSources(parser, undefined, poly1305Digest, "_blocks")) {
    const fn = source.statements.find(node => node instanceof FunctionDeclaration && node.name.text === "_blocks");
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement)) continue;
    const previous = parser.currentSource;
    try {
      parser.currentSource = source;
      const minimums = pairMinimum ? [pairMinimum, 0] : [0];
      const replacements = minimums.map(minimum => {
        const synthetic = new Source(SourceKind.User, source.normalizedPath, packedBlocks(factorWrap, minimum));
        const replacement = parser.parseTopLevelStatement(new Tokenizer(synthetic));
        return replacement instanceof FunctionDeclaration && replacement.body instanceof BlockStatement
          ? replacement.body.statements : undefined;
      });
      if (replacements.some(statements => !statements)) continue;
      fn.body.statements.unshift(...replacements.flatMap(statements => statements!));
      changed++;
    } finally {
      parser.currentSource = previous;
    }
  }
  return changed;
}
