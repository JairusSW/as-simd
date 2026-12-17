import b from "assemblyscript/binaryen";
import type { FirDotProfile } from "./target.js";
export declare function dotFirLoads(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, profile: FirDotProfile): number;
