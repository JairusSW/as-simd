import b from "assemblyscript/binaryen";
export type FloatPackSchedule = {
    kind: "bits" | "relaxed";
    nearestBytesOnly?: true;
};
export type SignedFloatPackSchedule = {
    kind: "bits" | "int-clamp" | "relaxed";
    bytesOnly?: true;
};
export declare function fuseSignedFloatPack(m: b.Module, func: number, expr: number, schedule: SignedFloatPackSchedule): number;
export declare function fuseFloatNarrow(m: b.Module, expr: number, schedule?: FloatPackSchedule): number;
export declare function lowerFloatClamp(m: b.Module, expr: number): number;
