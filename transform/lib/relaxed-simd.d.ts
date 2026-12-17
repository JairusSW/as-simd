import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
declare const dotAddSchedules: {
    parity: string;
    halves: string;
    portable: string;
};
export type RelaxedDotSchedule = keyof typeof dotAddSchedules;
export declare function lowerRelaxedBuiltins(source: Source, parse: (text: string) => Statement, dotSchedule: RelaxedDotSchedule): void;
export {};
