import { FieldAccessors } from "./field-copy.js";
import { Parser, Program } from "assemblyscript/dist/assemblyscript.js";
export declare function injectPortableVectors(parser: Parser, injectV128: boolean, baseDir: string, privateSimd: boolean, fuseWordStores: boolean, wordBulk?: {
    reverse: boolean;
    patterns: boolean;
    forward: boolean;
}, tuneByteDotScratch?: boolean): {
    rewritten: number;
    automaticWordStores: boolean;
    fusedWordMaps: boolean;
    privateByteDotScratch: boolean;
};
export declare function initializeVectorDefaults(program: Program, baseDir: string, accessors: FieldAccessors): void;
