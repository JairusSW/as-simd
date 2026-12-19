import { createHash } from "node:crypto";
import {
  FunctionDeclaration,
  Parser,
  Source,
} from "assemblyscript/dist/assemblyscript.js";
import { buildProofText } from "./source-tree.js";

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
// The known declarations must keep their exact normalized AST. Additional
// ordinary helpers can coexist with them if they cannot shadow a name used by
// the proven code or read one of the process-wide tuning aliases.
const knownFunctions: Record<keyof typeof fingerprints, ReadonlySet<string>> = {
  buffers: new Set([
    "decodeFloats",
    "decodeScaledMXBlock",
    "scaleFloatVector",
    "storeFloatPair",
    "decodeFP4",
    "decodeGroups",
    "decodePair",
    "encodeFloats",
    "encodeBF16",
    "encodeGroups",
    "convertFloat16BufferToFP8",
    "convertToFP8Groups",
    "halfToE5M2Word",
    "float16ToFP8Vector",
    "fp8Subnormal",
    "halfToE5M2Vector",
    "roundSignedHalfToE5M2",
    "roundBF16",
    "roundBF16Upper",
    "roundBF16Pair",
    "loadTail",
  ]),
  vector: new Set([
    "packSixBitPairs",
    "packEightFP6",
    "storeCompactSixteen",
    "floatNaNMask",
    "quietNaNs",
    "miniFloats",
    "widenHalfVector",
    "loadFourFP4",
    "loadFourFloats",
    "loadEightCompactCodes",
    "prepareCompactCodes",
    "widenPreparedCompact",
    "decodeCompactHalfwords",
    "widenCompactCodes",
    "roundMiniFloatGrid",
    "roundCappedFloatGrid",
    "encodeMiniFloats",
    "encodeHalfVector",
    "encodeFourFloats",
  ]),
  mx: new Set([
    "decodeUE8M0",
    "maxElementExponent",
    "mxBlockBytes",
    "maxU32",
    "largestMagnitude",
    "encodeScaledValue",
    "encodeScaledBlock",
    "adjustmentThreshold",
    "finiteBlockScale",
    "encodeSixteen",
    "encodeVectorBlock",
    "encodeMX",
    "encodeMXAdjusted",
    "encodeMXBlocks",
    "encodeSequentialBlocks",
    "decodeMX",
    "scaleFP4QuarterUnits",
    "scaledFP4Block",
    "fp4ScalePair",
    "fp4BiasedScalePair",
    "dotMX",
  ]),
};

function provenShape(source: Source, part: keyof typeof fingerprints): boolean {
  const statements = source.statements;
  const known = knownFunctions[part];
  const extras = statements.filter(
    (node): node is FunctionDeclaration =>
      node instanceof FunctionDeclaration && !known.has(node.name.text),
  );
  const retained = statements.filter(
    (node) => !extras.includes(node as FunctionDeclaration),
  );
  const printed = retained.map(buildProofText);
  if (printed.includes(undefined)) return false;
  const shape = printed.join("\n");
  if (createHash("sha256").update(shape).digest("hex") !== fingerprints[part])
    return false;
  for (const extra of extras) {
    const body = buildProofText(extra);
    if (body === undefined || extra.decorators?.length || /\bAS_SIMD_[A-Z0-9_]+\b/.test(body))
      return false;
    const name = extra.name.text;
    // An added declaration must not replace a builtin or imported call used
    // by any of the verified statements. A substring match is deliberately
    // conservative, including for non-ASCII AssemblyScript identifiers.
    if (shape.includes(name)) return false;
  }
  return true;
}

export function provenFloatSource(
  parser: Parser,
  part: keyof typeof fingerprints,
): Source | undefined {
  return parser.sources.find((source) => {
    if (!source.text.includes(markers[part])) return false;
    // Earlier passes may have already changed this AST; prove the input text.
    const fresh = new Parser();
    fresh.parseFile(source.text, source.normalizedPath, false);
    return provenShape(fresh.sources[0], part);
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
