import { create, storeRecord } from "./provider";

// The second call uses a global function alias supplied to asc with --use.
export function throughAlias(): i64 {
  const linked = create(2);
  storeRecord(linked, 0);
  const independent = new StaticArray<v128>(2);
  aliasedStore(independent, 1);
  return i64x2.extract_lane(independent[1], 1);
}
