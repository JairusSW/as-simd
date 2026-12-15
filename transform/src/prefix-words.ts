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
  const carryMask = `0x${((1n << BigInt(distance)) - 1n).toString(16)}`;
  const singleLaneCarry = !xor && stride === width && width < 8;
  const sumCarry = (a: string, b: string): string => singleLaneCarry
    ? `((${a}) + (${b})) & ${carryMask}` : combine(a, b);
  const rotateCarry = (phase: number): string =>
    `(((${carry} << ${distance - phase}) | (${carry} >> ${phase})) & ${carryMask})`;
  let repeated = 0n;
  for (let bit = 0; bit < 64; bit += distance) repeated |= 1n << BigInt(bit);
  const spread = (word: string) => repeated === 1n ? word : `(${word}) * 0x${repeated.toString(16)}`;
  const local: string[] = [];
  const independent = mode === "independent";
  const next = prefix + "Next";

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
      const lowTotal = `${lo} >> ${endShift}`, highTotal = `${hi} >> ${endShift}`;
      const total = singleLaneCarry ? `(${lowTotal}) + (${highTotal})` : combine(lowTotal, highTotal);
      local.push(`const ${middle} = ${sumCarry(carry, lowTotal)};
        const ${next} = ${sumCarry(carry, total)};
        ${lo} = ${combine(lo, spread(carry))};
        ${hi} = ${combine(hi, spread(middle))};`);
    } else local.push(`${lo} = ${combine(lo, spread(carry))};
      ${hi} = ${combine(hi, spread(`${lo} >> ${endShift}`))};`);
  } else {
    for (let bits = distance; bits < 128; bits *= 2) {
      const shifted = bits > 64 ? `${lo} << ${bits - 64}` :
        `((${hi} << ${bits}) | (${lo} >> ${64 - bits}))`;
      local.push(`${hi} = ${combine(hi, shifted)};`);
      if (bits < 64) local.push(`${lo} = ${combine(lo, `${lo} << ${bits}`)};`);
    }
    // At the high word and the final channel group, the stream starts at
    // different channel phases than it does at the start of the block.
    const rotated = rotateCarry(64 % distance);
    if (independent) local.push(`const ${next} = ${sumCarry(rotateCarry(128 % distance), `${hi} >> ${endShift}`)};`);
    local.push(`${lo} = ${combine(lo, spread(carry))};
      ${hi} = ${combine(hi, spread(rotated))};`);
  }
  return `{
    let ${carry}: u64 = 0;
    while (${count}--) {
      let ${lo} = load<u64>(${src});
      let ${hi} = load<u64>(${src}, 8);
      ${local.join("\n")}
      ${carry} = ${independent ? next : `${hi} >> ${endShift}`};
      store<u64>(${dst}, ${hi}, 8);
      store<u64>(${dst}, ${lo});
      ${src} += 16;
      ${dst} += 16;
    }
  }`;
}
