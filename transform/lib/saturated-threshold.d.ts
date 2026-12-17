import b from "assemblyscript/binaryen";
import { type summarizeChannels } from "./saturated-bias.js";
declare const relations: readonly ["gt", "le", "ge", "lt"];
export type SaturatedRelation = typeof relations[number] | "eq" | "ne";
type ChannelComparisonPlan = {
    constant: number[];
    relation?: undefined;
} | {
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
export declare function foldChannelThreshold(m: b.Module, expr: number): number;
export declare function channelThresholdPlan(chain: ReturnType<typeof summarizeChannels>, bounds: number[], order: typeof relations[number], reversed: boolean): ChannelComparisonPlan | undefined;
export declare function channelLabelPlan(chain: ReturnType<typeof summarizeChannels>, labels: number[], equal: boolean): ChannelComparisonPlan | undefined;
export declare function saturatedRailRelation(bits: 8 | 16, signed: boolean, relation: "eq" | "ne", cutoff: number): typeof relations[number] | undefined;
export declare function magnitudeThreshold(width: 8 | 16, relation: SaturatedRelation, signed: boolean, reversed: boolean, literal: number, ranges: boolean): {
    relation: SaturatedRelation;
    threshold: number;
    bias: number;
} | undefined;
export declare function saturatedDifferenceRelation(relation: SaturatedRelation, signed: boolean, reversed: boolean): SaturatedRelation | undefined;
export declare function translateSaturatedThreshold(bits: 8 | 16, signed: boolean, crossesAbove: boolean, cutoff: number, offset: number, subtract: boolean): number | undefined;
type ThresholdPlan = {
    bits: 8 | 16;
    signed: boolean;
    input: number;
    greater: boolean;
    cutoff: number;
    compare(value: number): number;
};
export declare function packedComparisonThreshold(m: b.Module, expr: number): Omit<ThresholdPlan, "compare"> | undefined;
export declare function wordThresholdFlags(m: b.Module, read: () => number, { bits, signed, cutoff, greater }: Pick<ThresholdPlan, "bits" | "signed" | "cutoff" | "greater">, lanes?: number): number;
export declare function saturatedThreshold(m: b.Module, expr: number, forwarded?: number): ThresholdPlan | undefined;
export declare function foldSaturatedThreshold(m: b.Module, expr: number): number;
export {};
