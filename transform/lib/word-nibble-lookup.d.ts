import { CallExpression, Expression, FunctionDeclaration } from "assemblyscript/dist/assemblyscript.js";
import { type SimpleNibbleLookup } from "./nibble-lookup-pattern.js";
type Lookup = SimpleNibbleLookup | {
    kind: "polynomial";
    coefficients: number[];
    additive: boolean;
};
export declare function planNibbleLookup(table: Expression): Lookup | undefined;
export declare function packedNibbleLookup(plan: Lookup, input: string, name: string, bounded: boolean, shift: number): string;
type Operation = (call: CallExpression) => string | undefined;
export declare function foldWordNibblePopcounts(fn: FunctionDeclaration, lane: Operation, vector: Operation, shift: Operation): void;
export {};
