import { Parser } from "assemblyscript/dist/assemblyscript.js";
type StructuralSchedule = "escapes" | "bits" | "words";
export declare function scheduleJsonStructural(parser: Parser, mode: StructuralSchedule): boolean;
export {};
