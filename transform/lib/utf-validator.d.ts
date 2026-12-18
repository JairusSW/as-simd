import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { matchedValidators, Validator } from "./utf-validator-pattern.js";
export { matchedValidators };
export declare const utfWordSchedules: readonly ["grouped", "sparse", "wide", "edge", "short", "resume", "carry", "pairs", "adaptive", "adaptive-short", "lookback2", "lookback3", "upper-pair", "classify", "two-byte", "two-byte-entry"];
export type UtfWordSchedule = typeof utfWordSchedules[number];
export declare function utfWordSchedule(requested: string | undefined, arch: string | undefined, engine: string | undefined, tuneDirty: boolean): UtfWordSchedule;
export declare function specializeUtfValidatorTiles(parser: Parser, validators: readonly Validator[], mode: string | undefined): number;
export declare function lowerUtfValidatorWords(parser: Parser, mode: UtfWordSchedule, foldPrefixPair: boolean, fallback?: UtfWordSchedule): number;
