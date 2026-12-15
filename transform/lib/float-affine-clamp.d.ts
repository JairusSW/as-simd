type Operation = "min" | "max" | "mul" | "add" | "sub";
export type FloatLiteralOperation<T> = {
    op: Operation;
    input: T;
    literal: number;
    literalFirst: boolean;
    replaceInput(input: T): T;
};
export declare function stripAffineFloatClamp<T>(value: T, floor: number, ceiling: number, conversionLimit: number, operation: (value: T) => FloatLiteralOperation<T> | undefined): T | undefined;
export {};
