import { serializeSourceRange } from "../upstream/assembly/serialize/index/source-range";
import { JSON } from "../upstream/assembly/index";
import { bs } from "../upstream/lib/as-bs";

export function emit(start: usize, end: usize): string {
  bs.reset();
  serializeSourceRange(start, end);
  return bs.out<string>();
}

export function forward(text: string): string {
  const object = JSON.parse<JSON.Obj>(text);
  if (!object._rawStart || object._rawEnd <= object._rawStart) throw new Error("expected retained JSON source");
  return JSON.stringify(object);
}
