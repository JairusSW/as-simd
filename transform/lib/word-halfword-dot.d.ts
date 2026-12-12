import { CallExpression } from "assemblyscript/dist/assemblyscript.js";
export declare function halfwordDotWeights(expr: CallExpression, splat: boolean, constructor: boolean): [number, number] | undefined;
export declare function packedHalfwordDot(weights: [number, number], input: string, name: string, prefix: string): {
    steps: string;
    value: string;
};
