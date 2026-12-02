import {
  ClassDeclaration,
  FunctionDeclaration,
  Source,
  SourceKind,
  Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { Transform } from "assemblyscript/dist/transform.js";

export default class extends Transform {
  afterParse(parser) {
    const mode = process.env.AS_SIMD_COLLECTOR_LINKS;
    if (!["store", "both"].includes(mode))
      throw Error("Expected store or both");
    const owner = parser.sources.find(
      (s) => s.normalizedPath === "~lib/rt/itcms.ts",
    );
    const object = owner?.statements.find(
      (s) => s instanceof ClassDeclaration && s.name.text === "Object",
    );
    if (!object) throw Error("Missing incremental collector Object");
    const previous = parser.currentSource;
    try {
      parser.currentSource = owner;
      function replace(method, pattern, replacement) {
        const fn = object.members.find(
          (s) => s instanceof FunctionDeclaration && s.name.text === method,
        );
        const body = fn.body.range.toString();
        if (!body.includes(pattern))
          throw Error("Unexpected collector method " + method);
        const src = new Source(
          SourceKind.User,
          owner.normalizedPath,
          "function placeholder(): void " + body.replace(pattern, replacement),
        );
        fn.body = parser.parseTopLevelStatement(new Tokenizer(src)).body;
      }
      replace(
        "linkTo",
        "this.nextWithColor = changetype<usize>(list) | withColor;\n    this.prev = prev;",
        "store<u64>(changetype<usize>(this), (u64(changetype<usize>(prev)) << 32) | u64(changetype<usize>(list) | withColor), 4);",
      );
      if (mode === "both") {
        replace(
          "unlink",
          "let next = this.next;",
          `const links = load<u64>(changetype<usize>(this), 4);
          let next = changetype<Object>(usize(links) & ~COLOR_MASK);`,
        );
        replace(
          "unlink",
          "let prev = this.prev;",
          "let prev = changetype<Object>(usize(links >> 32));",
        );
      }
    } finally {
      parser.currentSource = previous;
    }
  }
}
