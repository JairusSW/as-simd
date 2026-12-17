import { CallExpression, type Expression, type FunctionDeclaration, type Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export declare const saturationSchedules: readonly ["pair", "quad", "carry", "always", "adaptive", "vector", "bound", "hybrid", "mantissa", "wago-adaptive", "split-pair", "split-staged", "split-wide", "split-word", "multiply-mask", "multiply-mask-wide", "multiply-mask-word"];
export type SaturationSchedule = typeof saturationSchedules[number];
export type IndexedSaturationSchedule = "bound" | "staged" | "ordered";
export type UnsignedSaturationSchedule = "unsigned-word" | "unsigned-pair";
type Schedule = SaturationSchedule | UnsignedSaturationSchedule;
export type Saturation = {
    a: string;
    b: string;
    subtract: boolean;
    bits: number;
    unsigned: boolean;
};
export declare function matchWordSaturation(value: Expression, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined, resolve: (expr: Expression) => Expression): Saturation | undefined;
export declare function wordSaturationBody(saturation: Saturation, helper: string, prefix: string, schedule: Schedule, stageWords?: boolean, equal?: string, scanner?: string): string;
export declare function streamWordSaturation(fn: FunctionDeclaration, prefix: string, schedule: (sat: Saturation) => Schedule | undefined, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, definitions: string[], statement: (text: string) => Statement, scannedLoops?: Set<Statement>, halfwordScansOnly?: boolean): WordStreamSetup[];
export declare function streamIndexedWordSaturation(fn: FunctionDeclaration, prefix: string, select: (sat: Saturation) => IndexedSaturationSchedule | UnsignedSaturationSchedule | undefined, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, definitions: string[], statement: (text: string) => Statement, scannedLoops?: Set<Statement>): WordStreamSetup[];
export {};
