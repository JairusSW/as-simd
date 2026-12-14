export type SimpleNibbleLookup = {
    kind: "popcount";
} | {
    kind: "ordinal";
    bias: number;
    threshold: number;
    bump: number;
};
export declare function simpleNibbleLookup(bytes: readonly number[]): SimpleNibbleLookup | undefined;
