import { CallExpression, Expression, Statement } from "assemblyscript/dist/assemblyscript.js";
type Bias = {
    bits: 8 | 16;
    signed: boolean;
    dst: string;
    blocks: string;
};
type Ordered = {
    type: string;
    equal: boolean;
    bound: number;
    invert: boolean;
    source: boolean;
};
export type WordBiasMeter = {
    total: string;
    predicate: Ordered | {
        constant: boolean;
    };
};
export type WordBiasMeterMode = "source" | "output" | "arm64-wago";
export declare function biasMeter(seed: Statement | undefined, loop: Statement | undefined, bias: Bias, offsets: readonly number[], method: (call: CallExpression) => string | undefined, address: (expr: Expression, index: string) => string | undefined, mode: WordBiasMeterMode): WordBiasMeter | undefined;
export {};
