import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type PackedIntervalSchedule = "hybrid" | "hybrid-mask" | "stream" | "narrow-run" | "page" | "page-once" | "page-pair" | "page-pair-once";
export declare function isPackedIntervalSchedule(value: string | undefined): value is PackedIntervalSchedule;
export declare function schedulePackedIntervals(parser: Parser, schedule: PackedIntervalSchedule): number;
