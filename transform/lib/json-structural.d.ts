import { Parser } from "assemblyscript/dist/assemblyscript.js";
type StructuralSchedule = "escapes" | "bits" | "classify" | "sparse" | "words";
export declare function scheduleJsonStructural(parser: Parser, mode: StructuralSchedule): boolean;
export {};
