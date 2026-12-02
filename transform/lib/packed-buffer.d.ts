import { Source } from "assemblyscript/dist/assemblyscript.js";
export declare function normalizeBindingReturns(source: Source, helper: string): boolean;
export declare function lowerPackedBuffers(source: Source, alias: string, globalTargets: Set<string>, native?: boolean, rawEntry?: boolean): boolean;
export declare function lowerImportedBuffers(sources: Source[], allSources: Source[], alias: string, globalTargets: Set<string>): Set<Source>;
