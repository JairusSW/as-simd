import { Parser } from "assemblyscript/dist/assemblyscript.js";
export declare const utfWordSchedules: readonly ["grouped", "sparse", "wide", "edge", "short", "resume", "carry", "pairs", "adaptive", "adaptive-short", "lookback2", "lookback3", "upper-pair", "classify"];
export type UtfWordSchedule = typeof utfWordSchedules[number];
export declare function utfWordSchedule(requested: string | undefined, arch: string | undefined, engine: string | undefined, tuneDirty: boolean): UtfWordSchedule;
export declare function mergeUtfValidatorChunks(parser: Parser): number;
export declare function shareUtfValidatorNibbles(parser: Parser, moveLookup: boolean): number;
export declare function lowerUtfValidatorWords(parser: Parser, mode: UtfWordSchedule, foldPrefixPair: boolean): number;
