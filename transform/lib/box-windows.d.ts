import b from "assemblyscript/binaryen";
import type { BoxAverageInputs } from "./packed-arithmetic.js";
export declare function reuseBoxRows(m: b.Module, func: number, body: readonly number[], storeIndex: number, box: BoxAverageInputs, count: number, saved: number, name: string, width: number, minimum: number): number;
