import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type FloatMemoryMode } from "./float-words.js";
export declare function lowerWordExpressions(source: Source, prefix: string, injected: readonly string[], inlineHelpers: false | "masks" | "all", byteCounts: string, speedBuild: boolean, statement?: (text: string) => Statement, fuseStores?: boolean, tuneByteDotScratch?: boolean, countWordMaps?: boolean | "private", defaultPairwisePopcount?: boolean, stereoWordStores?: false | "all" | "halfwords", observableScratch?: boolean, floatMemory?: FloatMemoryMode, globalAliases?: ReadonlyMap<string, string>, equalWordInputs?: boolean, scalarMemory?: boolean): {
    helpers: string[];
    automaticWordStores: boolean;
    fusedWordMaps: boolean;
    privateWordScratch: boolean;
    packedStoreScratch: boolean;
    sampledEquality: boolean;
};
