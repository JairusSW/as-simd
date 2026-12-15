import assert from "node:assert/strict";
import { permuteWordBytes } from "../../transform/lib/word-byte-routing.js";

const u64 = value => BigInt.asUintN(64, value);
const u32 = value => BigInt.asUintN(32, value);
const helpers = {
  exchangeWordFields(word, distance, mask) {
    const changed = (word ^ (word >> distance)) & mask;
    return u64(word ^ changed ^ (changed << distance));
  },
  rotatePackedWord(word, distance) {
    return u64((word >> distance) | (word << (64n - distance)));
  },
  gatherEvenBytes(word) {
    let out = 0n;
    for (let i = 0n; i < 4n; i++)
      out |= ((word >> (16n * i)) & 255n) << (8n * i);
    return out;
  },
  spreadBytes32(word) {
    let out = 0n;
    for (let i = 0n; i < 4n; i++)
      out |= ((word >> (8n * i)) & 255n) << (16n * i);
    return out;
  },
};

function* permutations(lanes, first = 0) {
  if (first === lanes.length) {
    yield lanes;
    return;
  }
  for (let i = first; i < lanes.length; i++) {
    [lanes[first], lanes[i]] = [lanes[i], lanes[first]];
    yield* permutations(lanes, first + 1);
    [lanes[first], lanes[i]] = [lanes[i], lanes[first]];
  }
}

const input = 0x788bd4a916f309c2n;
let checked = 0;
for (const lanes of permutations([0, 1, 2, 3, 4, 5, 6, 7])) {
  const expected = lanes.reduce((result, lane, i) =>
    result | (((input >> BigInt(8 * lane)) & 255n) << BigInt(8 * i)), 0n);
  for (const packed of [false, true]) {
    const plan = permuteWordBytes(lanes, "helpers", packed);
    // The emitted AS bitwise expression is also valid BigInt arithmetic
    // after marking its numeric literals and supplying the word helpers.
    const expression = plan("word").replace(/\b(?:0x[\da-f]+|\d+)\b/g, literal => literal + "n");
    const run = Function("word", "helpers", "u32", "u64", "return " + expression);
    assert.equal(u64(run(input, helpers, u32, u64)), expected, lanes.join(","));
  }
  checked++;
}
assert.equal(checked, 40320);
console.log(`Verified both emitted plans for all ${checked} eight-byte permutations.`);
