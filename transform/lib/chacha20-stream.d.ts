import { BlockStatement, Parser } from "assemblyscript/dist/assemblyscript.js";
export declare const chacha20Digest = "a3d74a4ed680f8a9928d70a2dd6e8e46aa81129ede82b5b9250a8231385a1c2b";
interface ChaChaSchedule {
    bytes: number;
    load: string[];
    rounds: [string[], string[]];
    save: string[];
}
export declare function chacha20Schedule(core: BlockStatement, rows?: boolean): ChaChaSchedule | undefined;
export declare function chachaRotateHelpers(): string[];
export declare function packChaChaStream(parser: Parser, rowTail?: boolean): number;
export {};
