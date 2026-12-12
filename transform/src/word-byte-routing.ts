type PackedHalf = (words: string[]) => string;

/** Recognize the byte routes for two-channel interleave and channel extraction. */
export function packedByteRouting(bytes: readonly number[], prefix: string): PackedHalf[] | undefined {
  const halves: PackedHalf[] = [];
  for (let start = 0; start < 16; start += 8) {
    const lanes = bytes.slice(start, start + 8);
    const [a, b] = lanes;
    if (a % 4 === 0 && b % 4 === 0 &&
        lanes.every((lane, i) => lane === (i & 1 ? b : a) + (i >> 1))) {
      const spread = (words: string[], from: number) =>
        `${prefix}.spreadBytes32(u32(${words[from >> 3]}${from & 4 ? " >> 32" : ""}))`;
      halves.push(words => `${spread(words, a)} | (${spread(words, b)} << 8)`);
      continue;
    }
    const gathered = [2, 4].find(stride => {
      const lanesPerWord = 8 / stride;
      return lanes.every((lane, i) => {
        const first = lanes[i - (i % lanesPerWord)];
        return first % 8 < stride && lane === first + (i % lanesPerWord) * stride;
      });
    });
    if (!gathered) return;
    const lanesPerWord = 8 / gathered;
    const groups = lanes.filter((_, i) => i % lanesPerWord === 0);
    halves.push(words => groups.map((from, index) => {
      const shift = (from & 7) * 8;
      const word = words[from >> 3];
      const field = shift ? `${word} >> ${shift}` : word;
      const pack = gathered === 2
        ? `u64(${prefix}.gatherEvenBytes(${field}))`
        : `((${field}) & 0xff) | (((${field}) >> 24) & 0xff00)`;
      const place = index * lanesPerWord * 8;
      return place ? `((${pack}) << ${place})` : pack;
    }).join(" | "));
  }
  return halves;
}
