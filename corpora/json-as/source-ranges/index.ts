import { serializeSourceRange } from "../upstream/assembly/serialize/index/source-range";
import { bs } from "../upstream/lib/as-bs";
import { parse, serialize } from "./forward";

export function emit(start: usize, end: usize): string {
  bs.reset();
  serializeSourceRange(start, end);
  return bs.out<string>();
}

export function forward(text: string): string {
  return serialize(parse(text));
}
