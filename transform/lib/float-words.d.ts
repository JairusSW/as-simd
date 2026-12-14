type FloatLane = "f32" | "f64";
export declare function hasFloatArithmetic(source: string): boolean;
export declare function floatOperation(method: string): {
    type: FloatLane;
    name: string;
} | undefined;
export declare class FloatWords {
    private readonly steps;
    private readonly prefix;
    private readonly values;
    private readonly unpacked;
    private pending;
    reusedArithmetic: boolean;
    constructor(steps: string[], prefix: string);
    get hasValues(): boolean;
    evaluate(type: FloatLane, operation: string, values: string[]): string;
    write(type: FloatLane, arithmetic: boolean, lane: (i: number) => string): string;
    lanes(name: string, type: FloatLane): string[];
    pack(name: string): void;
    publish(): void;
    private declare;
    private half;
}
export {};
