import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type JsonDigitSchedule = "hybrid" | "hybrid-mask" | "stream" | "narrow-run";
export declare function scheduleJsonDigitRuns(parser: Parser, schedule: JsonDigitSchedule): boolean;
