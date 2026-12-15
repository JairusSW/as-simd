import { Parser } from "assemblyscript/dist/assemblyscript.js";
type PackedStringMode = "gp" | "simd" | "both" | "quoted";
export declare function schedulePackedJsonStrings(parser: Parser, mode: PackedStringMode): boolean;
export declare function scheduleJsonEscapeResume(parser: Parser, mode: "low" | "both"): boolean;
export {};
