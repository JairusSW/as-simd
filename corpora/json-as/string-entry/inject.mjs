import { readFileSync } from "node:fs";
import {
  BlockStatement,
  FunctionDeclaration,
  Source,
  SourceKind,
  Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { Transform } from "assemblyscript/dist/transform.js";

export default class extends Transform {
  afterParse(parser) {
    const mode = process.env.AS_SIMD_STRING_ENTRY;
    if (!["swar", "vector"].includes(mode))
      throw Error("Expected swar or vector");
    const owner = parser.sources.find((s) =>
      s.normalizedPath.endsWith("/assembly/deserialize/cursor.ts"),
    );
    const scan = owner?.statements.find(
      (s) =>
        s instanceof FunctionDeclaration && s.name.text === "plainStringEnd",
    );
    if (!(scan?.body instanceof BlockStatement))
      throw Error("Missing upstream plainStringEnd");
    const width = mode === "swar" ? 8 : 16;
    const helper = readFileSync(
      new URL(mode + ".ts", import.meta.url),
      "utf8",
    ).replace("export function entryOffset", "function __asSimdEntryOffset");
    const parse = (text) =>
      parser.parseTopLevelStatement(
        new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, text)),
      );
    const previous = parser.currentSource;
    try {
      parser.currentSource = owner;
      owner.statements.push(parse(helper));
      const wrapper = parse(`function placeholder(): void {
        if (isBoolean<ExactLong>() && ptr <= end && end - ptr >= ${width}) {
          const offset = __asSimdEntryOffset(ptr);
          if (offset != ${width}) return ptr + offset;
          ptr += ${width};
        }
      }`);
      scan.body.statements.unshift(wrapper.body.statements[0]);
    } finally {
      parser.currentSource = previous;
    }
  }
}
