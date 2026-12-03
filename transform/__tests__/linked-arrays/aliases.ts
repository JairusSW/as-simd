type RecordList = Records;
type Records = StaticArray<Lane>;
type Lane = Word;
type Word = v128;

export function make(lo: i64, hi: i64): RecordList {
  const data: Records = new StaticArray<Lane>(2);
  data[0] = i64x2(lo, hi);
  data[1] = i64x2(hi, lo);
  return data;
}
export function raw(lo: i64, hi: i64): i64 {
  const values = make(lo, hi);
  const p = changetype<usize>(values);
  return load<i64>(p, 8) + load<i64>(p, 24);
}

function scalarArray<Lane>(value: Lane): StaticArray<Lane> {
  const data = new StaticArray<Lane>(2);
  data[1] = value;
  return data;
}

export function scalar(value: i32): i32 {
  return load<i32>(changetype<usize>(scalarArray<i32>(value)), 4);
}
