import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
export declare function lowerWordDotStreams(source: Source, prefix: string, schedule: "packed" | "center" | "scalar" | "jsc-x64", parse: (text: string) => Statement): boolean;
