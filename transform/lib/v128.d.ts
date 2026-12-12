import { FieldAccessors } from "./field-copy.js";
import { Parser, Program } from "assemblyscript/dist/assemblyscript.js";
export declare function injectPortableVectors(parser: Parser, injectV128: boolean, baseDir: string, privateSimd: boolean, fuseWordStores: boolean, wordBulk?: {
    reverse: boolean;
    patterns: boolean;
    forward: boolean;
}, tuneByteDotScratch?: boolean, countWordMaps?: boolean | "private", defaultPairwisePopcount?: 32 | 64, stereoWordStores?: false | "all" | "halfwords"): {
    rewritten: number;
    automaticWordStores: boolean;
    fusedWordMaps: boolean;
    privateWordScratch: boolean;
};
export declare function initializeVectorDefaults(program: Program, baseDir: string, accessors: FieldAccessors): void;
