import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
type Utf16LengthSchedule = "seams" | "ascii" | "resume" | "outlined" | "outlined-ascii";
export declare function scheduleUtf16Length(parser: Parser, mode: Utf16LengthSchedule): Source | undefined;
export {};
