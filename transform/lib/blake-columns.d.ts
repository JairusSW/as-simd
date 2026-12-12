import { Parser } from "assemblyscript/dist/assemblyscript.js";
export declare function scheduleBlakeColumns(parser: Parser, includeTail?: boolean): boolean;
export declare function scheduleBlakeWholeBatch(parser: Parser, extendTree?: boolean): boolean;
export declare function scheduleBlakeScalarBatches(parser: Parser, mode: "calls" | "local"): boolean;
