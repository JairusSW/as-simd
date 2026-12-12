import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
export declare function signedDotLiteral(expr: Expression): number | undefined;
export declare function halfwordCoefficients(expr: CallExpression, splat: boolean, constructor: boolean): number[] | undefined;
export declare function halfwordDotWeights(expr: CallExpression, splat: boolean, constructor: boolean): [number, number] | undefined;
export declare function boundedHalfwordDot(weights: number[], bound: number): bigint[] | undefined;
export declare function packedBoundedDot(input: string, even: bigint, odd: bigint): string;
export declare function packedHalfwordDot(weights: [number, number], input: string, name: string, prefix: string, offset?: number): {
    steps: string;
    value: string;
};
