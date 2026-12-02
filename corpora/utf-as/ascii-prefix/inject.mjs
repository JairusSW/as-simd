import { readFileSync } from "node:fs";
import {
  BlockStatement,
  FunctionDeclaration,
  Source,
  SourceKind,
  Tokenizer,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { Transform } from "assemblyscript/dist/transform.js";

export default class extends Transform {
  afterParse(parser) {
    const owner = parser.sources.find((s) =>
      s.normalizedPath.endsWith("/assembly/utf/utf8.ts"),
    );
    const encode = owner?.statements.find(
      (s) =>
        s instanceof FunctionDeclaration && s.name.text === "utf16le_to_utf8",
    );
    if (!(encode?.body instanceof BlockStatement))
      throw Error("Missing UTF-16 encoder");
    const locals = encode.body.statements
      .filter((s) => s instanceof VariableStatement)
      .flatMap((s) => s.declarations);
    const i = locals.find((d) => d.name.text === "i"),
      out = locals.find((d) => d.name.text === "out");
    if (!i || !out) throw Error("Missing encoder cursors");
    const parse = (text) =>
      parser.parseTopLevelStatement(
        new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, text)),
      );
    const previous = parser.currentSource;
    try {
      parser.currentSource = owner;
      owner.statements.push(
        parse(readFileSync(new URL("prefix.ts", import.meta.url), "utf8")),
      );
      i.initializer = parse(
        "let i = asciiPrefix(src, dst, len);",
      ).declarations[0].initializer;
      out.initializer = parse(
        "let out = dst + usize(i);",
      ).declarations[0].initializer;
    } finally {
      parser.currentSource = previous;
    }
  }
}
