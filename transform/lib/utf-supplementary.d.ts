import { type UtfEncodeSchedule } from "./utf-supplementary-encode.js";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type SupplementaryPacking = "packed" | "dot" | "hybrid" | "hybrid-dot" | "half" | "words";
export declare const wordCodePoints = "\n@inline function __asSimdUtfWordPoints(input: u64): u64 {\n  const points = ((input & 0x0000000700000007) << 18) | ((input & 0x00003f0000003f00) << 4) |\n    ((input >> 10) & 0x00000fc000000fc0) | ((input >> 24) & 0x0000003f0000003f);\n  // A borrow across lanes is possible only if the low point is invalid.\n  // Its high bits then force the validation below to reject both lanes.\n  return points - 0x0001000000010000;\n}\n\n@inline function __asSimdUtfWordPairs(points: u64): u64 {\n  return 0xdc00d800dc00d800 | ((points >> 10) & 0x000003ff000003ff) |\n    ((points & 0x000003ff000003ff) << 16);\n}\n";
export type SupplementaryGroup = "pair" | "pair-mixed" | "pair-interleave";
export type UtfFixedWidth = "reuse" | "reload" | "two" | "two-mixed" | "two-window" | "two-window-mixed" | "two-window-probe";
export type ContinuationSchedule = "words" | "mixed" | "loads" | "mixed-loads" | "gate" | "load-gate" | "adaptive";
export declare function scheduleSupplementaryUtf(parser: Parser, placement?: "entry" | "reentry" | "adaptive" | "fused" | "probe" | "off", fixedWidth?: UtfFixedWidth, packing?: SupplementaryPacking, continuation?: ContinuationSchedule, encode?: UtfEncodeSchedule, paired?: SupplementaryGroup, bmpEncode?: boolean, encodeMasks?: "expose" | "fused"): boolean;
