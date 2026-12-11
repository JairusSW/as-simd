import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type SupplementaryPacking = "packed" | "dot" | "hybrid" | "hybrid-dot" | "half" | "words";
export declare function scheduleSupplementaryUtf(parser: Parser, placement?: "entry" | "reentry" | "adaptive" | "fused" | "off", fixedWidth?: "reuse" | "reload", packing?: SupplementaryPacking): boolean;
