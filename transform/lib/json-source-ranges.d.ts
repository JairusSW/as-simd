import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type SourceRangeSchedule = "1" | "fast" | "signed";
export declare function scheduleJsonSourceRanges(parser: Parser, schedule: SourceRangeSchedule): boolean;
