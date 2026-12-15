import b from "assemblyscript/binaryen";
export type ShiftedLaneStream = {
    mode: "loads" | "stores" | "both" | "first-input" | "second-input" | "both-inputs" | "late-inputs" | "xor-delta";
    phase: number;
    measured?: boolean;
};
export declare function shiftLaneStream(m: b.Module, func: number, value: number, sources: readonly number[], dst: number, count: number, label: string, { mode, phase, measured }: ShiftedLaneStream, minBlocks: number): number;
