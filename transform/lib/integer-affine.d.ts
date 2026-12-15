export type AffineWidth = 8 | 16 | 32 | 64;
export type AffineStage<T> = {
    input: T;
    width: AffineWidth;
    op: "add" | "sub" | "mul" | "rsub" | "shift";
    constants: readonly bigint[];
};
export declare function integerAffine<T>(outer: AffineStage<T>, read: (value: T) => AffineStage<T> | undefined): {
    input: T;
    width: AffineWidth;
    multipliers: bigint[];
    biases: bigint[];
    biased: boolean;
    scale: string;
    cost: number;
    stages: number;
    multiplies: boolean;
} | undefined;
