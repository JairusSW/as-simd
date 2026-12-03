import * as records from "./records";

export function producer(): (lo: i64, hi: i64) => StaticArray<v128> {
  return records.lanes;
}

export function originalType(): bool {
  const values = records.lanes(17, 139);
  return load<u32>(changetype<usize>(values) - 8) == idof<StaticArray<v128>>();
}
