import assert from "node:assert/strict";

export function scheduleSparseEvents(loop, mode) {
  if (mode === "leading") {
    const begin = loop.indexOf("      let carried = false;");
    const end = loop.indexOf("      const inside =", begin);
    assert.ok(begin >= 0 && end > begin);
    return loop.slice(0, begin) + `      let escapedQuotes: u64 = 0;
      if ((inString && (quotes & 1) != 0) ||
          v128.any_true(v128.or(v128.or(sa,sb), v128.or(sc,sd)))) {
        const slashes = __structuralBits(sa,sb,sc,sd);
        const beforeFirstQuote = (quotes & -quotes) - 1;
        let carried = false;
        if (inString && (slashes & beforeFirstQuote) == beforeFirstQuote) {
          let before = ptr - 2;
          while (before > srcStart && load<u16>(before) == BACK_SLASH) {
            carried = !carried;
            before -= 2;
          }
        }
        escapedQuotes = quotes & __structuralOddFollowers(slashes, carried);
      }
` + loop.slice(end);
  }

  const parity = "      const inside = __structuralInside(quotes & ~escapedQuotes, inString);";
  assert.equal(loop.split(parity).length, 2);
  const rareBracket = mode === "sparse" ? `          if (brackets &&
              (inString == ((popcnt(quotes & (brackets - 1)) & 1) != 0))) {
            const eventPtr = ptr + usize(ctz(brackets) << 1);
            if ((load<u16>(eventPtr) & 4) == 0) depth++;
            else if (--depth == 0) return eventPtr + 2;
          }
` : "";
  const sparse = mode === "sparse" ? "(brackets & (brackets - 1)) == 0" : "!brackets";
  return loop.replace(parity, `      if (!escapedQuotes) {
        const brackets = events & ~quotes;
        if (${sparse}) {
${rareBracket}          inString = inString != ((popcnt(quotes) & 1) != 0);
          ptr += 128;
          continue;
        }
      }
` + parity);
}
