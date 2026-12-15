type LaneBits = 16 | 32;
export declare function planLaneSet(bits: LaneBits, mask: number, members: number[], comparisons: number): {
    extra: number | undefined;
    fixed: number;
    expected: number;
    bias: number;
} | undefined;
export {};
