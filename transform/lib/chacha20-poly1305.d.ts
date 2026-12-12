import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type OpenSchedule = "serial" | "interleave" | "interleave-tail";
export type SealSchedule = "serial" | "interleave";
export type AeadDispatch = "inner" | "guard" | "copy";
export declare function prepareChaChaPoly(parser: Parser, openMode: OpenSchedule | undefined, sealMode: SealSchedule | undefined, factorWrap: boolean, dispatch?: AeadDispatch): () => number;
