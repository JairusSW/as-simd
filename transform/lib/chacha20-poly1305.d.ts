import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type OpenSchedule = "serial" | "interleave";
export declare function prepareChaChaPolyOpen(parser: Parser, mode: OpenSchedule, factorWrap: boolean): () => number;
