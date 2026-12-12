import { createHash } from "node:crypto";
import {
  ASTBuilder,
  BlockStatement,
  FunctionDeclaration,
  Source,
  Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { Transform } from "assemblyscript/dist/transform.js";

const signature =
  "442b54b2e56a8715d74a9b94f0588f319a45e697a495369c673b90e79a6314c7";
function scheduleJsonCoordinatePairs(parser, vectorStore) {
  let changed = 0;
  for (const owner of parser.sources) {
    if (
      !owner.normalizedPath.endsWith(
        "/assembly/deserialize/swar/array/float.ts",
      ) ||
      createHash("sha256").update(ASTBuilder.build(owner)).digest("hex") !==
        signature
    )
      continue;
    const pair = owner.statements.find(
      (node) =>
        node instanceof FunctionDeclaration &&
        node.name.text === "parseFixed14Pair",
    );
    if (
      !(pair instanceof FunctionDeclaration) ||
      !(pair.body instanceof BlockStatement)
    )
      continue;
    const body = pair.body.range.toString();
    const boundary = body.indexOf("let value0 =");
    if (boundary < 0) continue;
    const emit = vectorStore
      ? "v128.store(dataStart, divided);"
      : "store<f64>(dataStart, f64x2.extract_lane(divided, 0));\n    store<f64>(dataStart + 8, f64x2.extract_lane(divided, 1));";
    const bound = vectorStore
      ? " && u64(dataStart) + 16 <= (u64(memory.size()) << 16)"
      : "";
    const prefix = `
  if (JSON_STRICT && sizeof<E>() == sizeof<f64>() &&
      (mantissa0 | mantissa1) < ((<u64>1) << 53)${bound}) {
    const a = f64(negative0 ? -i64(mantissa0) : i64(mantissa0));
    const b = f64(negative1 ? -i64(mantissa1) : i64(mantissa1));
    const values = f64x2.replace_lane(f64x2.splat(a), 1, b);
    const divided = f64x2.div(values, f64x2.splat(loadPow10(14)));
    ${emit}
    return term1 + 2;
  }
  `;
    const source = new Source(
      0,
      owner.normalizedPath,
      "function __asSimdCoordinatePairs<E>(): usize " +
        body.slice(0, boundary) +
        prefix +
        body.slice(boundary),
    );
    const previous = parser.currentSource;
    try {
      parser.currentSource = owner;
      const parsed = parser.parseTopLevelStatement(new Tokenizer(source));
      if (
        !(parsed instanceof FunctionDeclaration) ||
        !(parsed.body instanceof BlockStatement)
      )
        continue;
      pair.body = parsed.body;
      changed++;
    } finally {
      parser.currentSource = previous;
    }
  }
  return changed;
}

export default class CoordinatePairs extends Transform {
  afterParse(parser) {
    const mode = process.env.AS_SIMD_JSON_COORDINATE_PAIRS;
    if (mode !== "lanes" && mode !== "store")
      throw Error("Expected lanes or store");
    if (scheduleJsonCoordinatePairs(parser, mode === "store") !== 1)
      throw Error("Expected one pinned coordinate parser");
  }
}
