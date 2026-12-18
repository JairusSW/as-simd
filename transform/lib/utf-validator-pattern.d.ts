import { FunctionDeclaration, IfStatement, Parser, Source, VariableStatement, WhileStatement } from "assemblyscript/dist/assemblyscript.js";
type DriverNames = {
    buf: string;
    len: string;
    pos: string;
    error: string;
    prevInput: string;
    prevIncomplete: string;
    basePtr: string;
    b0: string;
    b1: string;
    b2: string;
    b3: string;
    is_incomplete: string;
};
export type Validator = {
    source: Source;
    fn: FunctionDeclaration;
    loop: WhileStatement;
    dispatch: IfStatement;
    last: VariableStatement;
    names: DriverNames;
    scratch: string;
};
export declare function matchedValidators(parser: Parser): Iterable<Validator>;
export {};
