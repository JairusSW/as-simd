type FloatLane = "f32" | "f64";
export type FloatMemoryMode = "store" | "direct" | "profile";
export declare const floatBinaryOperators: ReadonlyMap<string, string>;
export declare function hasFloatArithmetic(source: string): boolean;
export declare function floatOperation(method: string): {
    type: FloatLane;
    name: string;
} | undefined;
export declare class FloatWords {
    private readonly steps;
    private readonly prefix;
    private readonly privateScratch;
    private readonly values;
    private readonly unpacked;
    private readonly loads;
    private pending;
    reusedArithmetic: boolean;
    constructor(steps: string[], prefix: string, privateScratch?: boolean);
    get hasValues(): boolean;
    memoryChainType(name: string, loads: ReadonlySet<string>): FloatLane | undefined;
    evaluate(type: FloatLane, operation: string, values: string[]): string;
    write(type: FloatLane, arithmetic: boolean, lane: (i: number) => string): string;
    load(ptr: string, offset: number, low: string, high: string): string;
    store(name: string, ptr: string, offset: number): string | undefined;
    lanes(name: string, type: FloatLane): string[];
    pack(name: string): void;
    publish(): void;
    private declare;
    private half;
}
export {};
