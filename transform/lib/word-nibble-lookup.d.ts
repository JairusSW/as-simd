import { Expression } from "assemblyscript/dist/assemblyscript.js";
type Lookup = {
    kind: "popcount";
} | {
    kind: "ordinal";
    bias: number;
    threshold: number;
    bump: number;
} | {
    kind: "polynomial";
    coefficients: number[];
    additive: boolean;
};
export declare function planNibbleLookup(table: Expression): Lookup | undefined;
export declare function packedNibbleLookup(plan: Lookup, input: string, name: string, bounded: boolean, shift: number): string;
export {};
