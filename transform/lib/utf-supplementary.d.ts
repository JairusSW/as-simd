import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type SupplementaryPacking = "packed" | "dot" | "hybrid" | "hybrid-dot" | "half" | "words";
export type UtfFixedWidth = "reuse" | "reload" | "two" | "two-mixed" | "two-window" | "two-window-mixed" | "two-window-probe";
export declare function scheduleSupplementaryUtf(parser: Parser, placement?: "entry" | "reentry" | "adaptive" | "fused" | "off", fixedWidth?: UtfFixedWidth, packing?: SupplementaryPacking): boolean;
