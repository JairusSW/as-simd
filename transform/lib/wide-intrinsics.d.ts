import binaryen from "assemblyscript/binaryen";
type Ref = binaryen.ExpressionRef;
export declare function wideStreamStore(module: binaryen.Module, store: binaryen.StoreInfo, bytes: 32 | 64): {
    direct: boolean;
    emit: (address: (ptr: Ref, offset: number) => Ref) => Ref;
} | undefined;
export declare function insertJSONEscapeCopyIntrinsic(module: binaryen.Module): number;
export declare function insertWideIntrinsicKernels(module: binaryen.Module): number;
export {};
