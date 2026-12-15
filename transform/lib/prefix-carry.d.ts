import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordPrefixMode } from "./prefix-words.js";
export declare function schedulePrefixCarries(source: Source, aliases?: ReadonlyMap<string, string>, contiguous?: boolean, normalize?: boolean): number;
export type PackedPrefixProfile = WordPrefixMode | "profile";
export declare function schedulePackedPrefixCarries(source: Source, aliases: ReadonlyMap<string, string> | undefined, mode: PackedPrefixProfile, lanes: string, parse: (text: string) => Statement): number;
export declare function scheduleNativePrefixCarries(source: Source, aliases: ReadonlyMap<string, string> | undefined, mode: "mixed" | "vector" | "v8" | "jsc", parse: (text: string) => Statement): number;
