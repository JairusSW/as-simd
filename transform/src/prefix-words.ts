export type WordPrefixMode = "shift" | "multiply" | "independent";

/** Emit a private, ordered memory32 loop for a recognized 16-byte prefix. */
export function packedPrefixLoop(src: string, dst: string, count: string, stride: number, width: number, xor: boolean,
  mode: WordPrefixMode, lanes: string, prefix: string): string {
  const carry = prefix + "Carry";
  const lo = prefix + "Lo", hi = prefix + "Hi";
  const combine = (a: string, b: string): string => xor ? `(${a}) ^ (${b})` : width === 8 ? `(${a}) + (${b})` :
    `${lanes}.i${width * 8}x${8 / width}.add(${a}, ${b})`;
  const distance = stride * 8;
  const endShift = 64 - distance;
  let repeated = 0n;
  for (let bit = 0; bit < 64; bit += distance) repeated |= 1n << BigInt(bit);
  const spread = (word: string) => repeated === 1n ? word : `(${word}) * 0x${repeated.toString(16)}`;
  const local: string[] = [];
  const independent = mode === "independent" && width === 1 && stride === 1;

  if (64 % distance === 0) {
    // Each packed word scans independently. The previous block only
    // affects the two final adds and the newly published carry.
    if (!xor && mode !== "shift" && width === 1 && stride === 1) {
      for (const word of [lo, hi]) {
        const even = word + "Even", odd = word + "Odd";
        local.push(`const ${even} = (${word} & 0x00ff00ff00ff00ff) * 0x0001000100010001;
          const ${odd} = ((${word} >> 8) & 0x00ff00ff00ff00ff) * 0x0001000100010001;
          ${word} = ((${even} + (${odd} << 16)) & 0x00ff00ff00ff00ff) |
            (((${even} + ${odd}) & 0x00ff00ff00ff00ff) << 8);`);
      }
    } else for (let bits = distance; bits < 64; bits *= 2) {
      for (const word of [lo, hi]) local.push(`${word} = ${combine(word, `${word} << ${bits}`)};`);
    }
    if (independent) {
      const middle = prefix + "Middle";
      const next = prefix + "Next";
      const apply = (a: string, b: string) => xor ? `${a} ^ (${b})` : `(${a} + (${b})) & 255`;
      const total = `(${lo} >> 56) ${xor ? "^" : "+"} (${hi} >> 56)`;
      local.push(`const ${middle} = ${apply(carry, `${lo} >> 56`)};
        const ${next} = ${apply(carry, total)};
        ${lo} = ${combine(lo, spread(carry))};
        ${hi} = ${combine(hi, spread(middle))};
        ${carry} = ${next};`);
    } else local.push(`${lo} = ${combine(lo, spread(carry))};
      ${hi} = ${combine(hi, spread(`${lo} >> ${endShift}`))};`);
  } else {
    for (let bits = distance; bits < 128; bits *= 2) {
      const shifted = bits > 64 ? `${lo} << ${bits - 64}` :
        `((${hi} << ${bits}) | (${lo} >> ${64 - bits}))`;
      local.push(`${hi} = ${combine(hi, shifted)};`);
      if (bits < 64) local.push(`${lo} = ${combine(lo, `${lo} << ${bits}`)};`);
    }
    const phase = 64 % distance;
    const mask = ((1n << BigInt(distance)) - 1n).toString(16);
    const rotated = `(((${carry} << ${distance - phase}) | (${carry} >> ${phase})) & 0x${mask})`;
    local.push(`${lo} = ${combine(lo, spread(carry))};
      ${hi} = ${combine(hi, spread(rotated))};`);
  }
  return `{
    let ${carry}: u64 = 0;
    while (${count}--) {
      let ${lo} = load<u64>(${src});
      let ${hi} = load<u64>(${src}, 8);
      ${local.join("\n")}
      ${independent ? "" : `${carry} = ${hi} >> ${endShift};`}
      store<u64>(${dst}, ${hi}, 8);
      store<u64>(${dst}, ${lo});
      ${src} += 16;
      ${dst} += 16;
    }
  }`;
}
