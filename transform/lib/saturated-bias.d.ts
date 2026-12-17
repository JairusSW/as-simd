import b from "assemblyscript/binaryen";
type Lane = {
    bits: 8 | 16;
    signed: boolean;
    add: number;
    sub: number;
};
export declare function laneValue(bits: 8 | 16, signed: boolean, raw: number): number;
export declare function saturatedOffset(m: b.Module, expr: number, lane: Lane): {
    input: number;
    amount: number;
    immediate: number;
    subtract: boolean;
} | undefined;
type Step = {
    op: "add_sat" | "sub_sat" | "min" | "max" | "add";
    value: number;
};
type Plan = {
    steps: Step[];
} | {
    constant: number;
};
export declare function saturatedBias(bits: 8 | 16, signed: boolean, offsets: readonly number[], maximumOperations?: number): Plan | undefined;
export declare function foldSaturatedBias(m: b.Module, expr: number): number;
type ChannelBiasMode = "all" | "byte-translation" | "clamp";
export declare function channelBiasMode(): ChannelBiasMode | undefined;
export declare function exposeChannelBiasInputs(m: b.Module, mode: ChannelBiasMode): void;
export declare function channelValues(m: b.Module, expr: number, lane: Pick<Lane, "bits" | "signed">): number[] | undefined;
export declare function channelConstant(m: b.Module, bits: 8 | 16, values: number[]): number;
export type ChannelStage = {
    op: "add_sat" | "sub_sat" | "min" | "max";
    values: number[];
};
export declare function channelBiasChain(m: b.Module, expr: number, format?: Pick<Lane, "bits" | "signed">): {
    channels: {
        lower: number;
        upper: number;
        delta: number;
    }[];
    min: number;
    max: number;
    perChannel: boolean;
    hasClamp: boolean;
    length: number;
    lane: {
        min: b.Operations;
        max: b.Operations;
        bits: 8;
        signed: true;
        add: b.Operations;
        sub: b.Operations;
    } | {
        min: b.Operations;
        max: b.Operations;
        bits: 8;
        signed: false;
        add: b.Operations;
        sub: b.Operations;
    } | {
        min: b.Operations;
        max: b.Operations;
        bits: 16;
        signed: true;
        add: b.Operations;
        sub: b.Operations;
    } | {
        min: b.Operations;
        max: b.Operations;
        bits: 16;
        signed: false;
        add: b.Operations;
        sub: b.Operations;
    };
    base: number;
} | undefined;
export declare function summarizeChannels(bits: 8 | 16, signed: boolean, stages: ChannelStage[]): {
    channels: {
        lower: number;
        upper: number;
        delta: number;
    }[];
    min: number;
    max: number;
    perChannel: boolean;
    hasClamp: boolean;
    length: number;
};
export declare function foldChannelClippedBias(m: b.Module, expr: number, mode?: ChannelBiasMode): number;
export {};
