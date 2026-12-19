import { Node, CallExpression } from "assemblyscript/dist/assemblyscript.js";
export declare function buildProofText(node: Node): string | undefined;
export declare function walk(node: Node, visit: (node: Node, parent: Node | null) => void, parent?: Node | null): void;
export declare function simpleType(node: Node | undefined, name: string): boolean;
export declare function genericLaneType(call: CallExpression): string | undefined;
