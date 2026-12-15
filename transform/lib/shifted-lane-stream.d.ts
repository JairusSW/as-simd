import b from "assemblyscript/binaryen";
export type ShiftedLaneStream = {
    mode: "loads" | "stores" | "both";
    phase: number;
};
export declare function shiftLaneStream(m: b.Module, func: number, value: number, src: number, dst: number, count: number, label: string, { mode, phase }: ShiftedLaneStream, minBlocks: number): number;
