import { FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export declare function streamBinaryMorphology(fn: FunctionDeclaration, prefix: string, width: number, definitions: string[], parse: (text: string) => Statement, extremaOnly?: boolean): WordStreamSetup[];
