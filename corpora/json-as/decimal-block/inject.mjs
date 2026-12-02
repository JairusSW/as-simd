import { readFileSync } from "node:fs";
import {
  FunctionDeclaration,
  Source,
  SourceKind,
  Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { Transform } from "assemblyscript/dist/transform.js";

export default class extends Transform {
  afterParse(parser) {
    const owner = parser.sources.find((s) =>
      s.normalizedPath.endsWith("/deserialize/swar/array/float.ts"),
    );
    if (!owner) throw Error("Missing upstream float array reader");
    const parse = (text) =>
      parser.parseTopLevelStatement(
        new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, text)),
      );
    const previous = parser.currentSource;
    let replacements = 0;
    try {
      parser.currentSource = owner;
      for (const fn of owner.statements) {
        if (!(fn instanceof FunctionDeclaration) || !fn.body) continue;
        const body = fn.body.range.toString();
        const changed = body.replace(
          /parse8Digits_PairMul\(load<u64>\((\w+)\), load<u64>\(\1, 8\)\)/g,
          (_, ptr) => {
            replacements++;
            return "decimalBlock(" + ptr + ")";
          },
        );
        if (changed !== body)
          fn.body = parse("function placeholder(): void " + changed).body;
      }
      if (replacements !== 4)
        throw Error("Expected four eight-digit reads, found " + replacements);
      owner.statements.push(
        parse(
          readFileSync(new URL("vector.ts", import.meta.url), "utf8").replace(
            "export function",
            "function",
          ),
        ),
      );
    } finally {
      parser.currentSource = previous;
    }
  }
}
