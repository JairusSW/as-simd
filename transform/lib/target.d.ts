export declare function simdTarget(): string | undefined;
export type I64ProductSchedule = "gp" | "mixed" | "auto";
export type IntegerProductFactoring = "all" | "qword";
export declare function integerProductFactoring(speedBuild: boolean): IntegerProductFactoring | undefined;
export declare function i64ProductProfile(speedBuild: boolean): I64ProductSchedule | "control" | undefined;
export declare function tunedI64ProductSchedule(loads: number, combinedInputs: boolean): "gp" | "mixed" | undefined;
export declare function targetScheduleEnabled(setting: string | undefined, portable: boolean): boolean;
export declare function wordProfileEnabled(option: string): boolean;
export declare function wordScratchMode(speedBuild: boolean): string | undefined;
export declare function exactMapSchedule(target: string | undefined, engine: string | undefined): "fusion" | "staged" | undefined;
export declare function sampledEqualityEnabled(speedBuild: boolean, native?: boolean): boolean;
export declare function laneEqualityMode(speedBuild: boolean): "halfwords" | "all" | undefined;
export declare function maskedRecordSchedule(speedBuild: boolean): "scratch" | "unfactored" | "factor" | undefined;
export declare function packedArithmeticSchedule(): {
    add32?: string;
    rotate32?: string;
};
export declare function wagoPluginEnabled(name: string): boolean;
export declare function wideIntrinsicsEnabled(): boolean;
