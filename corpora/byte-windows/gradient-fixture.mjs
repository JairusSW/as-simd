import { writeFileSync } from "node:fs";

const [destination] = process.argv.slice(2);
const windows = [
  ["gradientGray5x5", "i8x16", "u", 5, 5, 1],
  ["gradientSigned7x3", "i16x8", "s", 7, 3, 2],
  ["gradientDepth5x3", "i32x4", "u", 5, 3, 4],
  ["gradientRGBA5x3", "i8x16", "u", 5, 3, 4],
];

// Emit ordinary AssemblyScript with the range expression in the loop body.
// Each column uses the same lane type and the same row offsets for both extrema.
const programs = windows.map(([kernel, lane, sign, taps, rows, stride]) => {
  const cursors = Array.from({ length: rows }, (_, row) => "abcde"[row]);
  const columns = Array.from({ length: taps }, (_, col) => cursors.map(row => row + col));
  const pointers = cursors.slice(1).map((row, index) => rows === 5
    ? `  let ${row} = ${cursors[index]} + 256;`
    : `  let ${row}: usize = a + ${256 * (index + 1)};`);
  const loads = columns.flatMap((words, col) => words.map((word, row) =>
    `    const ${word} = v128.load(${cursors[row]}, ${col * stride});`));
  function extrema(op, id) {
    const combine = (a, b) => `${lane}.${op}_${sign}(${a}, ${b})`;
    const names = columns.map((_, col) => id + col);
    return [
      ...columns.map((words, col) => `    const ${names[col]} = ${words.reduce(combine)};`),
      `    const ${id} = ${names.reduce(combine)};`,
    ];
  }
  return [
    `export function ${kernel}(dst: usize, a: usize, blocks: u32): void {`,
    ...pointers,
    "  while (blocks--) {",
    ...loads,
    ...extrema("max", "high"),
    ...extrema("min", "low"),
    `    v128.store(dst, ${lane}.sub(high, low));`,
    ...cursors.map(row => `    ${row} += 16;`),
    "    dst += 16;",
    "  }",
    "}",
  ].join("\n");
});
writeFileSync(destination, programs.join("\n\n") + "\n");
