import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
declare const fingerprints: {
    readonly buffers: "59fab35303c7a0b17ad25ddd4f86882bcc61a73031f956d0debc842264dfc141";
    readonly vector: "a1e233eb6213db0751ddf0061afee9c07dd863bf3d76671fd8a24d8a8a129431";
    readonly mx: "f9776c379bd84c0860d7fe17e38fab751dd01eb111b4d8af3a59ff191029a666";
};
export declare function provenFloatSource(parser: Parser, part: keyof typeof fingerprints): Source | undefined;
export declare function aliasExclusive(parser: Parser, owner: Source | undefined, alias: string): boolean;
export {};
