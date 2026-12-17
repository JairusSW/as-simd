import b from "assemblyscript/binaryen";
export type FloatPackSchedule = {
    kind: "bits" | "relaxed";
    nearestBytesOnly?: true;
};
export type SignedFloatPackSchedule = "bits" | "int-clamp" | "relaxed";
export declare function fuseSignedFloatPack(m: b.Module, func: number, expr: number, schedule: SignedFloatPackSchedule): number;
export declare function fuseFloatNarrow(m: b.Module, expr: number, schedule?: FloatPackSchedule): number;
export declare function lowerFloatClamp(m: b.Module, expr: number): number;
