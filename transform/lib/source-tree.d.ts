import { Node } from "assemblyscript/dist/assemblyscript.js";
export declare function walk(node: Node, visit: (node: Node, parent: Node | null) => void, parent?: Node | null): void;
export declare function simpleType(node: Node | undefined, name: string): boolean;
