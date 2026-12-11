import { Parser } from "assemblyscript/dist/assemblyscript.js";
type Utf16LengthSchedule = "seams" | "ascii" | "resume";
export declare function scheduleUtf16Length(parser: Parser, mode: Utf16LengthSchedule): boolean;
export {};
