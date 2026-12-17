import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import { type SaturatedRelation } from "./saturated-threshold.js";
export declare function wordChannelLabel(expr: CallExpression, method: string, lane: (call: CallExpression) => string | undefined, builtin: (name: string) => boolean, resolve?: (value: Expression) => Expression): {
    bits: 8 | 16;
    input: Expression;
    plan: {
        constant?: undefined;
        relation: SaturatedRelation;
        bound: number[];
        correction?: {
            mask: number[];
            op: "and" | "or";
        };
        unsigned?: true;
        offsets?: number[];
    };
    type: string;
} | undefined;
export declare function channelLabelWord(match: NonNullable<ReturnType<typeof wordChannelLabel>>, prefix: string, word: string, start: number): string;
