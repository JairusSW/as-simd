import { Parser } from "assemblyscript/dist/assemblyscript.js";
declare const schedules: readonly ["clean", "stream", "hybrid", "escape", "escape-mask", "escape-copy"];
type JsonStringWordSchedule = typeof schedules[number];
export declare function isJsonStringWordSchedule(schedule: string): schedule is JsonStringWordSchedule;
export declare function lowerJsonStringWords(parser: Parser, schedule: JsonStringWordSchedule): boolean;
export {};
