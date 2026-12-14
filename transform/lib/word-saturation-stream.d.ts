import type { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export declare const saturationSchedules: readonly ["pair", "quad", "carry", "always", "adaptive", "vector", "bound", "hybrid", "wago-adaptive"];
type Schedule = typeof saturationSchedules[number];
export type Saturation = {
    a: string;
    b: string;
    subtract: boolean;
    bits: number;
};
export declare function streamWordSaturation(fn: FunctionDeclaration, prefix: string, schedule: (sat: Saturation) => Schedule, match: (store: CallExpression) => Saturation | undefined, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
export {};
