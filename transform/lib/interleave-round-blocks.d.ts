import b from "assemblyscript/binaryen";
export declare function interleaveRoundBlocks(m: b.Module, allowOtherWidths: boolean, blocks?: number, roundPairs?: number, transpose?: boolean, keepTwoBlockTail?: boolean): Set<number>;
