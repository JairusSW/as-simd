import assert from "node:assert/strict";

export function classifyBrackets(loop) {
  function replace(start, end, code) {
    const begin = loop.indexOf(start);
    const finish = loop.indexOf(end, begin);
    assert.ok(begin >= 0 && finish > begin);
    loop = loop.slice(0, begin) + code + loop.slice(finish);
  }
  replace("    let events =", "    if (quotes)", `    let outside: u64 = ~<u64>0;
`);
  loop = loop.replace("        while (events) {", `        let events =
          <u64>packedStructuralOrQuoteMask(a) | (<u64>packedStructuralOrQuoteMask(b) << 16) |
          (<u64>packedStructuralOrQuoteMask(c) << 32) | (<u64>packedStructuralOrQuoteMask(d) << 48);
        while (events) {`);
  replace("      events &= ~inside & ~quotes;", "      const count =", `      outside = ~inside;
    }
    const fold = i8x16.splat(<i8>0xdf);
    const af = v128.and(a, fold), bf = v128.and(b, fold);
    const cf = v128.and(c, fold), df = v128.and(d, fold);
    const left = i8x16.splat(91), right = i8x16.splat(93);
    const opening = outside & __structuralBits(
      i8x16.eq(af, left), i8x16.eq(bf, left), i8x16.eq(cf, left), i8x16.eq(df, left),
    );
    const closing = outside & __structuralBits(
      i8x16.eq(af, right), i8x16.eq(bf, right), i8x16.eq(cf, right), i8x16.eq(df, right),
    );
    let events = opening | closing;
    if (events) {
`);
  replace("        depth += <i32>popcnt(events) - 2 * count;", "      } else {", `        depth += <i32>popcnt(opening) - count;
`);
  const redundant = loop.lastIndexOf("    } else {\n      while (events)");
  const next = loop.lastIndexOf("    ptr += 128;");
  assert.ok(redundant > 0 && next > redundant);
  return loop.slice(0, redundant) + "    }\n" + loop.slice(next);
}
