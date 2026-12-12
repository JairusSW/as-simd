const words = Array.from({ length: 16 }, (_, i) => i);
const columns = [0, 1, 2, 3];
const sigma = ["0x61707865", "0x3320646e", "0x79622d32", "0x6b206574"];

function initial(i) {
  if (i < 4) return `i32x4.splat(${sigma[i]})`;
  if (i < 12) return `i32x4.splat(<i32>load32(key, ${i - 4}))`;
  if (i === 12) return "i32x4(counter, counter + 1, counter + 2, counter + 3)";
  return `i32x4.splat(<i32>load32(nonce, ${i - 12}))`;
}

function fourBlockFunction() {
  const code = [
    "function encryptFour(out: usize, input: usize, key: usize, nonce: usize, counter: i32): void {",
    ...words.map(i => `  let x${i} = ${initial(i)};`),
    "  for (let round = 0; round < 10; ++round) {",
  ];
  for (const half of [0, 1]) {
    const chains = columns.map(column => {
      const [a, b, c, d] = columns.map(row => `x${4 * row + ((column + row * half) & 3)}`);
      return [
        `${a} = i32x4.add(${a}, ${b});`,
        `${d} = rotate16(v128.xor(${d}, ${a}));`,
        `${c} = i32x4.add(${c}, ${d});`,
        `${b} = rotate12(v128.xor(${b}, ${c}));`,
        `${a} = i32x4.add(${a}, ${b});`,
        `${d} = rotate8(v128.xor(${d}, ${a}));`,
        `${c} = i32x4.add(${c}, ${d});`,
        `${b} = rotate7(v128.xor(${b}, ${c}));`,
      ];
    });
    for (let i = 0; i < chains[0].length; i++) {
      for (const chain of chains) code.push("    " + chain[i]);
    }
  }
  code.push("  }");
  for (const row of columns) {
    const w = row * 4;
    for (const i of columns) code.push(`  x${w + i} = i32x4.add(x${w + i}, ${initial(w + i)});`);
    for (const i of columns) {
      const left = w + 2 * (i & 1);
      const lane = i & 2;
      code.push(`  const r${row}_${i} = i32x4.shuffle(x${left}, x${left + 1},
    ${lane}, ${lane + 4}, ${lane + 1}, ${lane + 5});`);
    }
    for (const block of columns) {
      const left = block & 2;
      const lane = (block & 1) * 2;
      const offset = 64 * block + 16 * row;
      code.push(`  const k${row}_${block} = i32x4.shuffle(r${row}_${left}, r${row}_${left + 1},
    ${lane}, ${lane + 1}, ${lane + 4}, ${lane + 5});
  v128.store(out, v128.xor(k${row}_${block}, v128.load(input, ${offset})), ${offset});`);
    }
  }
  return code.concat("}").join("\n");
}

export function fourBlockStream(source) {
  const original = "  for (let i: u32 = 0; i < dataLength; i += 64) {";
  if (source.split(original).length !== 2) throw Error("Unexpected stream body");
  return source.replace(original, `
  let i: u32 = 0;
  // doStreamXORUpdate is only called with the library's distinct buffers.
  // Stop before any four-block group that would overflow the 32-bit counter.
  if (dataLength <= u32(CHACHA20_INPUT_LENGTH)) {
    while (dataLength - i >= 256) {
      const counter = load<u32>(counterPtr);
      if (counter > 0xfffffffb) break;
      encryptFour(outputPtr + i, inputPtr + i, keyPtr, counterPtr, <i32>counter);
      store<u32>(counterPtr, counter + 4);
      i += 256;
    }
  }
  for (; i < dataLength; i += 64) {`) + "\n" + fourBlockFunction();
}
