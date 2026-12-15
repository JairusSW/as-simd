import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
type StructuralSchedule = "escapes" | "bits" | "classify" | "sparse" | "depth" | "words" | "words-packed" | "late" | "lut" | "half" | "half-tail" | "half-prefix" | "half-prefix-first" | "half-prefix-select";
export declare function scheduleJsonStructural(parser: Parser, mode: StructuralSchedule, armWago?: boolean): Source | false;
export {};
