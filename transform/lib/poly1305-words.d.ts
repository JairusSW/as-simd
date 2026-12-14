import { Parser } from "assemblyscript/dist/assemblyscript.js";
export declare const poly1305Digest = "2a2f477fa93d8e0067cc539cbcdab70d31b6aa395ffcb4b141e3acec805e9dbf";
export declare function poly1305Schedule(factorWrap: boolean, pairBlocks?: boolean): {
    load: string[];
    step: string[];
    pairStep: string[];
    save: string[];
};
export declare function packPoly1305Words(parser: Parser, factorWrap: boolean, pairMinimum?: number): number;
