import { Source } from "assemblyscript/dist/assemblyscript.js";
export declare function lowerPackedBuffers(source: Source, alias: string, native?: boolean): boolean;
export declare function lowerImportedBuffers(sources: Source[], alias: string): Set<Source>;
