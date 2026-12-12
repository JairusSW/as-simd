import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
export type UtfEncodeSchedule = "direct" | "points" | "entry";
export declare function scheduleUtfSupplementaryEncode(parser: Parser, owner: Source, packing: UtfEncodeSchedule): boolean;
export declare function scheduleUtfBmpEncode(parser: Parser, owner: Source): boolean;
export declare function scheduleUtfEncodeMasks(parser: Parser, owner: Source, expose: boolean): boolean;
