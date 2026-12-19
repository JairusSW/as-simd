import { createHash } from "node:crypto";
import { ASTBuilder, Parser, } from "assemblyscript/dist/assemblyscript.js";
const fingerprints = {
    buffers: "59fab35303c7a0b17ad25ddd4f86882bcc61a73031f956d0debc842264dfc141",
    vector: "a1e233eb6213db0751ddf0061afee9c07dd863bf3d76671fd8a24d8a8a129431",
    mx: "f9776c379bd84c0860d7fe17e38fab751dd01eb111b4d8af3a59ff191029a666",
};
const markers = {
    buffers: "AS_SIMD_BF16_ENCODE",
    vector: "AS_SIMD_MINIFLOAT_GRID",
    mx: "AS_SIMD_MX_FP4_PIPELINE",
};
export function provenFloatSource(parser, part) {
    return parser.sources.find((source) => {
        if (!source.text.includes(markers[part]))
            return false;
        const fresh = new Parser();
        fresh.parseFile(source.text, source.normalizedPath, false);
        const shape = fresh.sources[0].statements
            .map((node) => ASTBuilder.build(node))
            .join("\n");
        return (createHash("sha256").update(shape).digest("hex") === fingerprints[part]);
    });
}
export function aliasExclusive(parser, owner, alias) {
    if (!owner)
        return false;
    const identifier = new RegExp(`\\b${alias}\\b`);
    return !parser.sources.some((source) => source !== owner && identifier.test(source.text));
}
