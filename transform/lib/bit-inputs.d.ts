import b from "assemblyscript/binaryen";
export declare class BitInputs {
    private readonly memory;
    private readonly type;
    readonly values: Map<string, number>;
    private readonly reads;
    private readonly bindings;
    private readonly order;
    constructor(memory: boolean, type?: number);
    get writesLocals(): boolean;
    read(expr: number): string | undefined;
    capture(m: b.Module, func: number): {
        prefix: number[];
        values: Map<string, number>;
    };
}
