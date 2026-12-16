import b from "assemblyscript/binaryen";
import { type Format } from "./float-bits.js";
type Conversion = {
    width: 32 | 64;
    signed: boolean;
    vector: boolean;
};
export type IntegerFloatComparisonMode = boolean | "scalar" | "no-signed-vector-f32";
export declare function readIntegerConversion(ref: number): (Conversion & {
    input: number;
}) | undefined;
export declare function emitIntegerFloatComparison(m: b.Module, format: Format, conversion: Conversion & {
    input: number;
}, constants: readonly bigint[], predicate: number): number;
export declare function emitIntegerFloatIntersection(m: b.Module, format: Format, conversion: Conversion & {
    input: number;
}, left: {
    values: readonly bigint[];
    predicate: number;
}, right: {
    values: readonly bigint[];
    predicate: number;
}): number;
export {};
