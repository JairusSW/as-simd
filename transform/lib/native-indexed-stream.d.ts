import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
export type NativeIndexedProfile = "all" | "v8" | "jsc" | "wago" | "saturation" | "arm64-wago" | "x64-wago" | "x64-pointwise";
export declare function lowerNativeIndexedStreams(source: Source, profile: NativeIndexedProfile, statement: (text: string) => Statement): void;
