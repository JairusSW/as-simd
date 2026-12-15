import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type OpenSchedule = "serial" | "serial-tail" | "interleave" | "interleave-tail";
export type SealSchedule = "serial" | "interleave";
export type AeadDispatch = "inner" | "guard" | "copy";
export type AeadGroups = "legacy" | "split" | "pair" | "row2";
export declare function prepareChaChaPoly(parser: Parser, openMode: OpenSchedule | undefined, sealMode: SealSchedule | undefined, factorWrap: boolean, dispatch?: AeadDispatch, groups?: AeadGroups): () => number;
