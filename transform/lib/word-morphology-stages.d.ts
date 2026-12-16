import { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export declare function streamWordMorphologyStages(fn: FunctionDeclaration, prefix: string, schedule: string, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
