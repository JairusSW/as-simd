import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type OpenSchedule = "serial" | "interleave" | "interleave-tail";
export declare function prepareChaChaPolyOpen(parser: Parser, mode: OpenSchedule, factorWrap: boolean): () => number;
