import * as types from "./vector-alias";

type Alias<T> = T;
let last: Alias<types.Block>;

export function exchangeLast(next: types.Block): types.Block {
  const old = last;
  last = next;
  return old;
}
