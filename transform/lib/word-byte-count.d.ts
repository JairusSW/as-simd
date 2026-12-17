import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
export declare function lowerWordByteCounts(source: Source, prefix: string, injected: readonly string[], mode: string, statementAt?: (text: string) => Statement, speedBuild?: boolean): string[];
