import b from "assemblyscript/binaryen";
export declare function nativeWindowSchedule(): {
    layout: string;
    minimum: number;
    adaptive: boolean;
} | undefined;
export declare function reuseNativeWindows(m: b.Module, func: number, body: readonly number[], count: number, saved: number, loopName: string, schedule: NonNullable<ReturnType<typeof nativeWindowSchedule>>): number;
