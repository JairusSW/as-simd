import b from "assemblyscript/binaryen";
export type FloatPackSchedule = {
    kind: "bits" | "relaxed";
    nearestBytesOnly?: true;
};
export declare function fuseFloatNarrow(m: b.Module, expr: number, schedule?: FloatPackSchedule): number;
export declare function lowerFloatClamp(m: b.Module, expr: number): number;
