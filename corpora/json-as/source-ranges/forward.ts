import { JSON } from "../upstream/assembly/index";

export function parse(text: string): JSON.Obj {
  const value = JSON.parse<JSON.Obj>(text);
  if (!value._rawStart || value._rawEnd <= value._rawStart) throw new Error("expected retained JSON source");
  return value;
}

export function serialize(value: JSON.Obj): string {
  return JSON.stringify(value);
}
