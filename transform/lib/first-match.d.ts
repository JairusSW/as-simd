import b from "assemblyscript/binaryen";
export declare function groupFirstMatch(m: b.Module, expr: number, func: number, armSchedule?: "group" | "probe", requestedExtrema?: {
    mask: "1" | "any";
    guarded: boolean;
    guardedOnly: boolean;
    only: boolean;
}): number;
