import { type UtfEncodeSchedule } from "./utf-supplementary-encode.js";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type SupplementaryPacking = "packed" | "dot" | "hybrid" | "hybrid-dot" | "half" | "words";
export type SupplementaryGroup = "pair" | "pair-mixed" | "pair-interleave";
export type UtfFixedWidth = "reuse" | "reload" | "two" | "two-mixed" | "two-window" | "two-window-mixed" | "two-window-probe";
export type ContinuationSchedule = "words" | "mixed" | "loads" | "mixed-loads" | "gate" | "load-gate" | "adaptive";
export declare function scheduleSupplementaryUtf(parser: Parser, placement?: "entry" | "reentry" | "adaptive" | "fused" | "probe" | "off", fixedWidth?: UtfFixedWidth, packing?: SupplementaryPacking, continuation?: ContinuationSchedule, encode?: UtfEncodeSchedule, paired?: SupplementaryGroup): boolean;
