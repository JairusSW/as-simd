import { parse4Digits_PairMul, parse8Digits_PairMul } from "../corpora/json-window/upstream/assembly/util/swar-int";

export function digit4(p: usize): u32 {
  return parse4Digits_PairMul(load<u64>(p));
}

export function digit8(p: usize): u32 {
  return parse8Digits_PairMul(load<u64>(p), load<u64>(p, 8));
}

export function separate8(p: usize, q: usize): u32 {
  return parse8Digits_PairMul(load<u64>(p), load<u64>(q));
}
