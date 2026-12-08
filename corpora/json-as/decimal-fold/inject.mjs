import { readFileSync } from "node:fs";
import { FunctionDeclaration, Source, SourceKind, Tokenizer } from "assemblyscript/dist/assemblyscript.js";
import { Transform } from "assemblyscript/dist/transform.js";

export default class extends Transform {
  afterParse(parser) {
    const owner = parser.sources.find(s => s.normalizedPath.endsWith("/deserialize/swar/array/float.ts"));
    if (!owner) throw Error("Missing upstream float array reader");
    const parse = text => parser.parseTopLevelStatement(new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, text)));
    const previous = parser.currentSource;
    try {
      parser.currentSource = owner;
      let changed = 0;
      for (const fn of owner.statements) {
        if (!(fn instanceof FunctionDeclaration) || !fn.body || !["parseFixed14Pair", "parseFloatElementSWAR"].includes(fn.name.text)) continue;
        let src = fn.body.range.toString();
        const n = /const a(0|1|) = parse8Digits_PairMul\(load<u64>\((frac[01]?)\), load<u64>\(\2, 8\)\);\s+const c\1 = parse4Digits_PairMul[^;]+;\s+const (d(?:0|1|)12) = [^;]+;\s+const (d(?:0|1|)13) = [^;]+;/g;
        const suffixes = fn.name.text === "parseFixed14Pair" ? ["0", "1"] : [""];
        src = src.replace(n, (_, index, fraction) => {
          changed++;
          return `const m${index} = fraction14(${fraction});`;
        });
        if (src === fn.body.range.toString()) continue;
        for (const s of suffixes) {
          const d1 = s + "12";
          const d2 = s + "13";
          if (s) {
            const pattern = new RegExp(`a${s} == U32.MAX_VALUE \\|\\|\\s*c${s} == U32.MAX_VALUE \\|\\|\\s*d${d1} > 9 \\|\\|\\s*d${d2} > 9 \\|\\|`);
            if (!pattern.test(src)) throw Error("Missing pair guard " + s);
            src = src.replace(pattern, `m${s} == u64.MAX_VALUE ||`);
          } else {
            src = src.replace(/a != U32.MAX_VALUE &&\s+c != U32.MAX_VALUE &&/, "m != u64.MAX_VALUE &&")
              .replace(/ &&\s+d12 <= 9 &&\s+d13 <= 9/, "");
          }
          const mantissa = new RegExp(`<u64>a${s} \\* 1_000_000 \\+\\s+<u64>c${s} \\* 100 \\+\\s+<u64>\\(d${d1} \\* 10 \\+ d${d2}\\)`);
          if (!mantissa.test(src)) throw Error("Missing mantissa combine " + s);
          src = src.replace(mantissa, `m${s}`);
        }
        fn.body = parse("function placeholder(): void " + src).body;
      }
      if (changed !== 3) throw Error("Expected three 14-digit fractions, found " + changed);
      owner.statements.push(parse(readFileSync(new URL("./fraction.ts", import.meta.url), "utf8").replace("export function", "function")));
    } finally { parser.currentSource = previous; }
  }
}
