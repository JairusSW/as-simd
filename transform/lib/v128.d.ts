import { Parser, Program } from "assemblyscript/dist/assemblyscript.js";
export declare function injectPortableVectors(parser: Parser, injectV128: boolean, baseDir: string, privateSimd: boolean): number;
export declare function initializeVectorDefaults(program: Program, baseDir: string): void;
