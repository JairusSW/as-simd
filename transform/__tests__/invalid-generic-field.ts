import { Pair, ReadonlyPair } from "./generic-fields";

class RecordValue {
  value: i32;
}

export function missingReference(): i32 {
  return new Pair<RecordValue>().first.value;
}

export function readonlyWrite(): void {
  const pair = new ReadonlyPair<v128>(i32x4.splat(1));
  pair.previous = i32x4.splat(2);
}
