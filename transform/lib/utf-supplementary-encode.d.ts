import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
export type UtfEncodeSchedule = "direct" | "points" | "entry" | "hybrid" | "hybrid-mul";
export type UtfEncodeProbes = "lazy" | "reuse";
export declare function scheduleUtfSupplementaryEncode(parser: Parser, owner: Source, packing: UtfEncodeSchedule): boolean;
export type UtfBmpSchedule = "single" | "pair" | "quad";
export declare function scheduleUtfBmpEncode(parser: Parser, owner: Source, schedule: UtfBmpSchedule, single: boolean): boolean;
export declare function scheduleUtfEncodeMasks(parser: Parser, owner: Source, expose: boolean): boolean;
export declare function scheduleUtfEncodeProbes(parser: Parser, owner: Source, mode: UtfEncodeProbes): boolean;
