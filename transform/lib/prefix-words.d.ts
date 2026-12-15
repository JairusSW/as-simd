export type WordPrefixMode = "shift" | "multiply" | "independent";
export declare function packedPrefixLoop(src: string, dst: string, count: string, stride: number, width: number, xor: boolean, mode: WordPrefixMode, lanes: string, prefix: string): string;
