import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type JsonDigitSchedule = "hybrid" | "hybrid-mask" | "stream" | "narrow-run" | "page" | "page-pair" | "page-once" | "page-pair-once";
export declare function scheduleJsonDigitRuns(parser: Parser, schedule: JsonDigitSchedule): boolean;
