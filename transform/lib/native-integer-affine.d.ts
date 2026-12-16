import b from "assemblyscript/binaryen";
import type { IntegerProductFactoring } from "./target.js";
export declare function fuseIntegerAffine(m: b.Module, expr: number, factorProducts?: IntegerProductFactoring): number;
