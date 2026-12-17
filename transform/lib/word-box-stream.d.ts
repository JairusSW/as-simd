import { CallExpression, type FunctionDeclaration, type Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
type Method = (call: CallExpression) => string | undefined;
export declare function streamWordBoxes(fn: FunctionDeclaration, prefix: string, vectors: number, vector: Method, lane: Method, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
export {};
