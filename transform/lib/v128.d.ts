import { FieldAccessors } from "./field-copy.js";
import { Parser, Program } from "assemblyscript/dist/assemblyscript.js";
import type { FloatMemoryMode } from "./float-words.js";
import { type NativeIndexedProfile } from "./native-indexed-stream.js";
import { type PackedPrefixProfile } from "./prefix-carry.js";
import { type WordBulkModes } from "./reverse-word-bulk.js";
export declare function injectPortableVectors(parser: Parser, injectV128: boolean, baseDir: string, privateSimd: boolean, fuseWordStores: boolean, wordBulk?: WordBulkModes, tuneByteDotScratch?: boolean, countWordMaps?: boolean | "private", defaultPairwisePopcount?: boolean, stereoWordStores?: false | "all" | "halfwords", floatMemory?: FloatMemoryMode, nativeIndexedStreams?: NativeIndexedProfile, wordPrefix?: PackedPrefixProfile, scalarMemory?: boolean): {
    rewritten: number;
    automaticWordStores: boolean;
    fusedWordMaps: boolean;
    privateWordScratch: boolean;
    packedStoreScratch: boolean;
    sampledEquality: boolean;
};
export declare function initializeVectorDefaults(program: Program, baseDir: string, accessors: FieldAccessors): void;
