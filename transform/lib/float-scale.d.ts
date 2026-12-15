export type FloatPrecision = "f32" | "f64";
export type FloatSign = "keep" | "flip" | "clear" | "set";
export type ExponentScale = {
    shift: number;
    sign: FloatSign;
    steps: number;
};
export declare const floatSignFlip: Record<FloatSign, FloatSign>;
export declare const unscaled: ExponentScale;
export declare function exactBinaryExponent(magnitude: number): number | undefined;
export declare function appendExponentScale(input: ExponentScale, type: FloatPrecision, factor: number, divide: boolean): ExponentScale | undefined;
