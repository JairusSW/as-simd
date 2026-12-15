import b from "assemblyscript/binaryen";
export type ShiftedLaneStream = {
    mode: "loads" | "stores" | "both";
    phase: number;
    measured?: boolean;
};
export declare function shiftLaneStream(m: b.Module, func: number, value: number, src: number, dst: number, count: number, label: string, { mode, phase, measured }: ShiftedLaneStream, minBlocks: number): number;
