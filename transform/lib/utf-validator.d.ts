import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type UtfWordSchedule = "grouped" | "sparse" | "wide";
export declare function lowerUtfValidatorWords(parser: Parser, mode: UtfWordSchedule): number;
