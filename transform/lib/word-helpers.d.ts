import { Expression, Source } from "assemblyscript/dist/assemblyscript.js";
export type WordHelper = {
    params: string[];
    writes: {
        name: string;
        value: Expression;
    }[];
    result: Expression;
    returnType: string;
};
type EqualityPlan = {
    operands: readonly Expression[];
    bits: bigint;
};
type EqualityHelper = {
    arity: number;
} & ({
    bits: bigint;
    selector?: undefined;
} | {
    selector: {
        parameters: string[];
        types: string[];
        body: string;
    };
    bits?: undefined;
});
export declare function wordEqualityHelpers(source: Source, equality: (result: Expression) => EqualityPlan | undefined, aliases: ReadonlyMap<string, string> | undefined): Map<string, EqualityHelper>;
export declare function wordHelpers(source: Source, resultTypes: readonly string[], aliases?: ReadonlyMap<string, string>): Map<string, WordHelper>;
export {};
