import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
export declare function wordChannelLabel(expr: CallExpression, method: string, lane: (call: CallExpression) => string | undefined, builtin: (name: string) => boolean, resolve?: (value: Expression) => Expression): {
    bits: 8 | 16;
    input: Expression;
    plan: {
        constant?: undefined;
        relation: import("./saturated-threshold.js").SaturatedRelation;
        bound: number[];
        correction?: number[];
        unsigned?: true;
        offsets?: number[];
    };
    type: string;
    equal: boolean;
} | undefined;
export declare function channelLabelWord(match: NonNullable<ReturnType<typeof wordChannelLabel>>, prefix: string, word: string, start: number): string;
