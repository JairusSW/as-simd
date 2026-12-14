import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
export declare function lowerWordExpressions(source: Source, prefix: string, injected: readonly string[], inlineHelpers: false | "masks" | "all", byteCounts: string, speedBuild: boolean, statement?: (text: string) => Statement, fuseStores?: boolean, tuneByteDotScratch?: boolean, countWordMaps?: boolean | "private", defaultPairwisePopcount?: boolean, stereoWordStores?: false | "all" | "halfwords", observableScratch?: boolean, floatMemory?: "store" | "direct"): {
    helpers: string[];
    automaticWordStores: boolean;
    fusedWordMaps: boolean;
    privateWordScratch: boolean;
    packedStoreScratch: boolean;
};
