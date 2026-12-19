import { createHash } from "node:crypto";
import {
  ASTBuilder,
  Parser,
  Source,
} from "assemblyscript/dist/assemblyscript.js";

// These switches select alternate arithmetic in the float library. A path is
// not evidence that a consumer's copy still has the operations we measured.
const fingerprints = {
  buffers: "59fab35303c7a0b17ad25ddd4f86882bcc61a73031f956d0debc842264dfc141",
  vector: "a1e233eb6213db0751ddf0061afee9c07dd863bf3d76671fd8a24d8a8a129431",
  mx: "f9776c379bd84c0860d7fe17e38fab751dd01eb111b4d8af3a59ff191029a666",
} as const;
const markers = {
  buffers: "AS_SIMD_BF16_ENCODE",
  vector: "AS_SIMD_MINIFLOAT_GRID",
  mx: "AS_SIMD_MX_FP4_PIPELINE",
} as const;

export function provenFloatSource(
  parser: Parser,
  part: keyof typeof fingerprints,
): Source | undefined {
  return parser.sources.find((source) => {
    if (!source.text.includes(markers[part])) return false;
    // Earlier passes may have already changed this AST; prove the input text.
    const fresh = new Parser();
    fresh.parseFile(source.text, source.normalizedPath, false);
    const shape = fresh.sources[0].statements
      .map((node) => ASTBuilder.build(node))
      .join("\n");
    return (
      createHash("sha256").update(shape).digest("hex") === fingerprints[part]
    );
  });
}

// AssemblyScript aliases are global. Do not tune a matching library copy if
// another source also references the same identifier.
export function aliasExclusive(
  parser: Parser,
  owner: Source | undefined,
  alias: string,
): boolean {
  if (!owner) return false;
  const identifier = new RegExp(`\\b${alias}\\b`);
  return !parser.sources.some(
    (source) => source !== owner && identifier.test(source.text),
  );
}
