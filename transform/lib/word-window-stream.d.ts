import type { CallExpression, Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export type WordWindow = {
    source: string;
    lane: string;
    laneBytes: number;
    tapStride: number;
    max: boolean;
    start: number;
    taps: number;
};
export type RowWordWindow = WordWindow & {
    rows: string[];
};
export declare function qualifiedPairedWindow(window: WordWindow): boolean;
export declare function selectedChannelWindow({ lane, start, tapStride, taps }: WordWindow): boolean;
type PairSchedule = "all" | "loads" | "v8" | "jsc";
export declare function streamWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined, match: (call: CallExpression, resolve: (expr: Expression) => Expression) => WordWindow | undefined, definitions: string[], statement: (text: string) => Statement, paired?: PairSchedule, tunedHalfRange?: boolean, ordered?: boolean): WordStreamSetup[];
export declare function streamIndexedWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined, match: (call: CallExpression, resolve: (expr: Expression) => Expression, pointer: (expr: Expression) => string | undefined) => WordWindow | undefined, definitions: string[], statement: (text: string) => Statement, paired?: PairSchedule, ordered?: boolean, indexedPairs?: boolean): WordStreamSetup[];
export declare function streamRowWordWindows(fn: FunctionDeclaration, prefix: string, balanced: boolean, match: (call: CallExpression, aliases: ReadonlyMap<string, Expression>) => RowWordWindow | undefined, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
export declare function streamWordGradients(fn: FunctionDeclaration, prefix: string, outputWords: number, match: (call: CallExpression, aliases: ReadonlyMap<string, Expression>) => RowWordWindow | undefined, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
export {};
