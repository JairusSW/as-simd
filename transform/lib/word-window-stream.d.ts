import type { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export type WordWindow = {
    source: string;
    lane: string;
    laneBytes: number;
    max: boolean;
    start: number;
    taps: number;
};
export declare function qualifiedPairedWindow(window: WordWindow): boolean;
type PairSchedule = "all" | "v8" | "jsc";
export declare function streamWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined, match: (call: CallExpression) => WordWindow | undefined, definitions: string[], statement: (text: string) => Statement, paired?: PairSchedule): WordStreamSetup[];
export {};
