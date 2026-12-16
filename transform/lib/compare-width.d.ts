export type LaneRelation = "eq" | "ne" | "lt" | "le" | "gt" | "ge";
export declare const reverseLaneRelation: Record<LaneRelation, LaneRelation>;
export declare function mixedComparisonMask(relation: LaneRelation, leftSigned: boolean, signedOrder: boolean): {
    checkLeft: boolean;
    truthWhenHigh: boolean;
};
export declare function narrowComparisonConstant(bits: 8 | 16, signedExtension: boolean, literal: number): number | undefined;
export declare function planPackedThreshold(bits: 8 | 16, values: readonly number[], signedExtension: boolean, signed: boolean, relation: LaneRelation): {
    threshold: number[];
    always: number[];
    never: number[];
};
export declare function planPackedFloatThreshold(bounds: readonly number[], signed: boolean, relation: LaneRelation): {
    threshold: number[];
    always: number[];
    never: number[];
};
