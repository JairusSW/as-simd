import b from "assemblyscript/binaryen";
export declare function specializeRuntimeReciprocal(m: b.Module, func: number, loop: b.LoopInfo, header: b.BlockInfo, guard: b.IfInfo, body: readonly number[], counter: number, writes: ReadonlyMap<number, number>, fallback: number, schedule: (loop: number) => number): number;
