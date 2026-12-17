import b from "assemblyscript/binaryen";
export declare function nativeBinaryWindowSchedule(speedBuild: boolean, override?: "tree4"): ReturnType<typeof nativeWindowSchedule>;
export declare function nativeRuntimeMorphology(speedBuild: boolean): {
    schedule: {
        layout: string;
        minimum: number;
        adaptive: boolean;
        wide: {
            layout: string;
            taps: number;
            minimum: number;
        } | undefined;
        laneWindows: {
            layout: string;
            minimum: number;
            maximum: undefined;
        } | {
            layout: string;
            minimum: number;
            maximum: number;
        } | undefined;
        stridedEngine: string | undefined;
        rowLayouts: string[];
        rowMinimum: number;
        binaryExtremaOnly: boolean;
        rectangularGradientRows: number;
    };
    packedWide: boolean;
    packedRows: string | undefined;
} | undefined;
export declare function nativeBoxSumSchedule(speedBuild: boolean): ReturnType<typeof nativeWindowSchedule>;
export declare function nativeWindowSchedule(speedBuild: boolean): {
    layout: string;
    minimum: number;
    adaptive: boolean;
    wide: {
        layout: string;
        taps: number;
        minimum: number;
    } | undefined;
    laneWindows: {
        layout: string;
        minimum: number;
        maximum: undefined;
    } | {
        layout: string;
        minimum: number;
        maximum: number;
    } | undefined;
    stridedEngine: string | undefined;
    rowLayouts: string[];
    rowMinimum: number;
    binaryExtremaOnly: boolean;
    rectangularGradientRows: number;
} | undefined;
export declare function reuseNativeWindows(m: b.Module, func: number, body: readonly number[], count: number, saved: number, loopName: string, schedule: NonNullable<ReturnType<typeof nativeWindowSchedule>>, runtimeOnly?: {
    packedWide: boolean;
    packedRows?: string;
}): number;
