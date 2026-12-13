import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
export type UtfDecodeDispatch = "plan" | "loads" | "pack" | "table-compact" | "table-shared";
export declare function scheduleUtfDecodeDispatch(parser: Parser, owner: Source, schedule: UtfDecodeDispatch): boolean;
