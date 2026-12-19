import { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
import { type WordPredicateMode } from "./word-multi-stream.js";
import { type Saturation, type SaturationSchedule } from "./word-saturation-stream.js";
import type { WordHelper } from "./word-helpers.js";
type ShuffleSchedule = {
    reverse?: string;
    permutation?: string;
    indexed?: boolean;
};
export type CursorMapSchedule = "selected" | "portable" | "logic-three" | "word" | "tile";
export declare function streamWordUnary(fn: FunctionDeclaration, prefix: string, { width: wordWidth, schedule: unarySchedule }: {
    width: number;
    schedule?: string;
}, floatWidth: number, floatMemory: string, binaryWidth: number, binaryMemory: string, binaryPreset: string | undefined, scaleSchedule: string | undefined, indexed: false | "all" | "v8" | "jsc" | "wago" | "predicate", specializeEqual: boolean, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, resolveHelper: (call: CallExpression) => WordHelper | undefined, definitions: string[], statement: (text: string) => Statement, shuffleStreams: ShuffleSchedule, injected: readonly string[], saturationSchedule?: (sat: Saturation) => SaturationSchedule | undefined, cursorMaps?: CursorMapSchedule, clampSchedule?: {
    width: number;
    perChannelOnly: boolean;
}, predicateStreams?: WordPredicateMode, channelLabels?: (name: string) => boolean, scannedLoops?: ReadonlySet<Statement>): WordStreamSetup[];
export {};
