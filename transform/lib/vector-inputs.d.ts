import b from "assemblyscript/binaryen";
export declare class VectorInputs {
    private readonly memory;
    readonly values: Map<string, number>;
    private readonly reads;
    private readonly bindings;
    private readonly order;
    constructor(memory: boolean);
    get writesLocals(): boolean;
    read(expr: number): string | undefined;
    capture(m: b.Module, func: number): {
        prefix: number[];
        values: Map<string, number>;
    };
}
