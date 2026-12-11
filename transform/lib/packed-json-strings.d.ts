import { Parser } from "assemblyscript/dist/assemblyscript.js";
type PackedStringMode = "gp" | "simd" | "both";
export declare function schedulePackedJsonStrings(parser: Parser, mode: PackedStringMode): boolean;
export {};
