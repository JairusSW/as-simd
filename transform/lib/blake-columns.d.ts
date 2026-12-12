import { Parser } from "assemblyscript/dist/assemblyscript.js";
export declare function scheduleBlakeColumns(parser: Parser, includeTail?: boolean): boolean;
export declare function scheduleBlakeWholeBatch(parser: Parser, mode?: "exact" | "tree" | "partial" | "partial-four" | "partial-four-short" | "partial-three" | "partial-three-four" | "three"): boolean;
export declare function scheduleBlakeScalarBatches(parser: Parser, mode: "calls" | "local"): boolean;
