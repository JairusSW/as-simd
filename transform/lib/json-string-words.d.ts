import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { type BulkCopySchedule } from "./clean-copy-runs.js";
declare const schedules: readonly ["clean", "stream", "hybrid", "escape", "escape-mask", "escape-copy", "escape-resume", "escape-unicode", "escape-tiered", "escape-prefix"];
type JsonStringWordSchedule = typeof schedules[number];
export declare function isJsonStringWordSchedule(schedule: string): schedule is JsonStringWordSchedule;
export declare function lowerJsonStringWords(parser: Parser, schedule: JsonStringWordSchedule, bulkCopies?: BulkCopySchedule): boolean;
export {};
