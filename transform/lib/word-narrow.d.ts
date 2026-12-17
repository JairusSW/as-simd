import { CallExpression, FunctionDeclaration, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
type Method = (expr: CallExpression) => string | undefined;
export declare function wordRepairedCompare(root: CallExpression, op: string | undefined, lane: Method, shift: Method): {
    left: IdentifierExpression;
    right: IdentifierExpression;
    type: string;
    swap: boolean;
    flags: boolean[];
} | undefined;
export declare function packedQuarter(expr: CallExpression, operation: Method, lane: Method): {
    a: IdentifierExpression;
    b: IdentifierExpression;
    type: string;
    bias: number;
} | undefined;
type NarrowOptions = {
    averages?: boolean;
    differences?: boolean;
    gains?: boolean;
    wrapping?: boolean;
    saturation?: boolean;
    crossSignSaturation?: boolean;
    weighted?: boolean;
    masks?: boolean;
    mixedMasks?: boolean | "ordered";
    packedLimits?: boolean;
    packedFloatLimits?: boolean;
    packedFloatPairs?: boolean;
};
export declare function foldWordNarrowing(fn: FunctionDeclaration, injected: readonly string[], operation: Method, lane: Method, shift: Method, options: NarrowOptions): {
    average: boolean;
    gain: boolean;
    wrapping: boolean;
    saturation: boolean;
    weighted: boolean;
    masks: boolean;
};
export {};
