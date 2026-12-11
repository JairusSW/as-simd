import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Transform } from "assemblyscript/dist/transform.js";
import { BlockStatement, FunctionDeclaration, Source, SourceKind, Tokenizer } from "assemblyscript/dist/assemblyscript.js";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");

export default class HandPackedStrings extends Transform {
  afterParse(parser) {
    const source = parser.sources.find(file => file.normalizedPath.endsWith("/assembly/serialize/simd/string.ts"));
    assert.ok(source, "json-as SIMD writer");
    const tokenizer = new Tokenizer(new Source(SourceKind.User, source.normalizedPath,
      read("hand.ts") + "\nfunction __shortProbe(): void {\n" + read("short.txt") +
      "\n}\nfunction __mediumProbe(): void {\n" + read("medium.txt") + "\n}\n"));
    const previous = parser.currentSource;
    parser.currentSource = source;
    try {
      const functions = Array.from({ length: 7 }, () => parser.parseTopLevelStatement(tokenizer));
      for (const fn of functions) assert.ok(fn instanceof FunctionDeclaration);
      for (const [name, dispatch] of [
        ["serializeShortStringReservedAt_SIMD", functions[5]],
        ["serializeMediumStringReservedAt_SIMD", functions[6]],
      ]) {
        const original = source.statements.find(stmt => stmt instanceof FunctionDeclaration && stmt.name.text === name);
        assert.ok(original?.body instanceof BlockStatement && dispatch.body instanceof BlockStatement, name);
        original.body.statements.unshift(...dispatch.body.statements);
      }
      source.statements.push(...functions.slice(0, 5));
    } finally {
      parser.currentSource = previous;
    }
  }
}
