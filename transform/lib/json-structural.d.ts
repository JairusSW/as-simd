import { Parser } from "assemblyscript/dist/assemblyscript.js";
type StructuralSchedule = "escapes" | "bits" | "classify" | "sparse" | "depth" | "words" | "late" | "lut" | "half" | "half-tail";
export declare function scheduleJsonStructural(parser: Parser, mode: StructuralSchedule, armWago?: boolean): boolean;
export {};
