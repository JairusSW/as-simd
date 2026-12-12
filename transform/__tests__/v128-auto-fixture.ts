function blend(a: v128, b: v128): v128 {
  const sum = v128.add<i8>(a, b);
  const delta = v128.sub<i8>(a, b);
  return v128.xor(sum, delta);
}

export function autoV128(a: i8, b: i8): i32 {
  const av: v128 = v128.splat<i8>(a);
  const bv: v128 = v128.splat<i8>(b);
  const mixed: v128 = blend(av, bv);
  const expected: v128 = v128.splat<i8>(((a + b) as i8) ^ ((a - b) as i8));
  const equal: v128 = v128.eq<i8>(mixed, expected);
  return (
    (v128.extract_lane<i8>(mixed, 7) as i32) ^ (v128.bitmask<i8>(equal) << 8)
  );
}

export function autoV128Memory(ptr: usize, a: i32, b: i32): i32 {
  const av = v128.load(ptr);
  const bias = v128.add<i32>(v128.splat<i32>(a), v128.splat<i32>(b));
  v128.store(ptr, v128.add<i32>(av, bias));
  return v128.any_true(v128.eq<i32>(av, v128.load(ptr))) ? 1 : 0;
}

export function genericMemory(dst: usize, src: usize): void {
  store<v128>(dst, load<v128>(src, 1), 2);
}

export function secondVector(dst: usize, src: usize): usize {
  const offset = sizeof<v128>();
  store<v128>(dst, load<v128>(src + offset));
  return alignof<v128>();
}

export function packedBytes(index: i32): u32 {
  const data = new StaticArray<v128>(3);
  data[1] = i32x4.splat(0x12345678);
  unchecked(data[2] = data[1]);
  __collect();
  const ptr = changetype<usize>(data);
  store<u8>(ptr + 32, 0xff);
  return u32(i32x4.extract_lane(data[index], 0)) ^ u32(data.length);
}

function readEscaped(data: StaticArray<v128>): i32 {
  return i32x4.extract_lane(data[0], 0);
}

export function escapedBuffer(): i32 {
  const data = new StaticArray<v128>(1);
  data[0] = i32x4.splat(19);
  return readEscaped(data);
}

export function booleanTree(dst: usize, a: usize, b: usize): void {
  v128.store(dst, v128.bitselect(
    v128.andnot(v128.load(a), v128.load(b)),
    v128.not(v128.or(v128.load(a), v128.load(b))),
    v128.xor(v128.load(a), v128.load(dst)),
  ));
}

function storeAcross(data: StaticArray<v128>, index: i32): void {
  data[index] = i32x4.splat(0x12345678);
}
function relayAcross(index: i32, data: StaticArray<v128>): u32 {
  storeAcross(data, index);
  __collect();
  return load<u32>(changetype<usize>(data) + (usize(index) << 4));
}

export function acrossCalls(index: i32): u32 {
  const data: StaticArray<v128> = new StaticArray<v128>(3);
  return relayAcross(index, data);
}

export function acrossSecondCaller(): u32 {
  const data = new StaticArray<v128>(2);
  storeAcross(data, 1);
  return load<u32>(changetype<usize>(data) + 16);
}

function fromUnknown(data: StaticArray<v128>): i32 {
  return i32x4.extract_lane(data[0], 1);
}
export function publicBufferReader(data: StaticArray<v128>): i32 {
  return fromUnknown(data);
}
export function mixedCallers(): i32 {
  const data = new StaticArray<v128>(1);
  data[0] = i32x4.splat(47);
  return fromUnknown(data);
}

export function genericTree(dst: usize, src: usize): void {
  v128.store(dst, v128.add_sat<u8>(v128.load(src, 1), v128.splat<i8>(24)));
}

@inline function allocateVectors(n: i32): StaticArray<v128> {
  return new StaticArray<v128>(n);
}

function identityVectors(input: StaticArray<v128>, recurse: bool): StaticArray<v128> {
  const alias: StaticArray<v128> = input;
  if (recurse) return identityVectors(alias, false);
  return alias;
}

export function returnedBuffer(index: i32): u32 {
  const first = allocateVectors(3);
  const second = first;
  const buffer: StaticArray<v128> = identityVectors(second, true);
  buffer[index] = i32x4.splat(0x12345678);
  __collect();
  return load<u32>(changetype<usize>(first) + (usize(index) << 4));
}

export function directBuffer(): u32 {
  return relayAcross(2, identityVectors(new StaticArray<v128>(3), true));
}

function mixedFactory(): StaticArray<v128> {
  const data = new StaticArray<v128>(1);
  data[0] = i32x4.splat(73);
  return data;
}

export function escapingFactory(): StaticArray<v128> {
  return mixedFactory();
}
export function readMixedFactory(): i32 {
  return i32x4.extract_lane(mixedFactory()[0], 2);
}

export function transferFault(index: i32, src: usize): i32 {
  const buffer = allocateVectors(1);
  buffer[index] = v128.load(src);
  return load<i32>(changetype<usize>(buffer));
}

export function overlappingTransfer(p: usize): void {
  const buffer = allocateVectors(2);
  const base = changetype<usize>(buffer);
  buffer[0] = v128.load(p);
  buffer[1] = v128.load(p + 16);
  buffer[1] = v128.load(base + 11);
  v128.store(base + 3, buffer[1]);
  v128.store(p, buffer[0]);
  v128.store(p + 16, buffer[1]);
}

type VectorBlock = VectorWord;
type VectorWord = v128;

function sizeOfParameter<VectorBlock>(): usize {
  return sizeof<VectorBlock>();
}

export function copyVectorAlias(dst: usize, src: usize): usize {
  store<VectorBlock>(dst, load<VectorWord>(src, 1), 2);
  return sizeof<VectorBlock>() + alignof<VectorWord>() + sizeOfParameter<u8>();
}

import { move } from "./generic-memory-fixture";

export function moveGenericVector(dst: usize, src: usize): usize {
  return move<VectorBlock>(dst, src);
}

export function moveGenericDouble(dst: usize, src: usize): usize {
  return move<f64>(dst, src);
}

export function moveGenericByte(dst: usize, src: usize): usize {
  return move<u8>(dst, src);
}

import { v128_swar } from "../../assembly/v128/fallback";
export function lastHighWord(): u64 { return v128_swar.take_hi(); }

export function mutateRecords(n: i32, target: i32, start: i32, end: i32, index: i32): u64 {
  const data = new StaticArray<v128>(n);
  data.fill(i64x2(910, 129));
  for (let i = 1; i < n; i++) data[i] = i64x2(i + 11, i + 71);
  data.copyWithin(target, start, end);
  data.reverse();
  const raw = changetype<usize>(data);
  let hash: u64 = u64(i64x2.extract_lane(data.at(index), 1));
  for (let j = 0; j < n * 2; j++) hash = hash * 31 + load<u64>(raw + (usize(j) << 3));
  return hash;
}

export function readRelative(dst: usize, index: i32): void {
  const records = new StaticArray<v128>(3);
  records[0] = i64x2(10, 20);
  records[2] = i64x2(30, 40);
  v128.store(dst, records.at(index));
}

import { byType, byValue } from "./vector-traits-generic";

class TraitRecord { value: i32; }
@unmanaged class PlainTraitRecord { value: i32; }

export function typeTraits(kind: i32): i32 {
  if (kind == 0) return byType<v128>() + (byValue(i8x16.splat(0)) << 3);
  if (kind == 1) return byType<i32>() + (byValue(15) << 3);
  if (kind == 2) return byType<TraitRecord>() + (byValue(new TraitRecord()) << 3);
  if (kind == 3) return byType<PlainTraitRecord>() + (byValue(changetype<PlainTraitRecord>(8)) << 3);
  return byType<TraitRecord | null>() + (byValue<TraitRecord | null>(null) << 3);
}

let traitCalls: i32;
function nextVector(): v128 { traitCalls++; return i8x16.splat(1); }

export function evaluatedTraits(): i32 {
  traitCalls = 0;
  const a = isVector<v128>(nextVector());
  const b = isReference(nextVector());
  const c = isManaged(nextVector());
  return traitCalls * 10 + i32(a) + 2 * i32(b) + 4 * i32(c);
}

function shadowTrait(isManaged: (n: i32) => bool): bool {
  return isManaged(3);
}
export function shadowedTrait(): bool { return shadowTrait((n: i32): bool => n == 3); }

let countReads: i32;
function countAddress(p: usize): usize { countReads++; return p; }
export function countSignsAt(p: usize): i32 {
  countReads = 0;
  const a = popcnt(i16x8.bitmask(v128.load(countAddress(p), 2, 1)));
  const b = popcnt(v128.bitmask<i64>(load<v128>(countAddress(p), 2, 1)));
  return a + 16 * b + 256 * countReads;
}
function customCount(popcnt: (x: i32) => i32, p: usize): i32 {
  return popcnt(i8x16.bitmask(v128.load(p)));
}
export function shadowedCount(p: usize): i32 {
  return customCount((x: i32): i32 => x + 17, p);
}

type DefaultVector = v128;
namespace VectorDefaults {
  export let value: DefaultVector;
}
class VectorHolder {
  static value: v128;
  value: DefaultVector;
}

export function defaultVectorLane(value: i64): i64 {
  const first = new VectorHolder();
  const second = new VectorHolder();
  first.value = i64x2.splat(value);
  const previous = i64x2.extract_lane(VectorHolder.value, 0);
  VectorHolder.value = first.value;
  return previous + i64x2.extract_lane(second.value, 1)
    + i64x2.extract_lane(VectorDefaults.value, 0);
}

const escapedStatic: StaticArray<v128> = [, ,];
const escapedDynamic: v128[] = [, ,];
export function collectionLane(kind: i32, lane: i32): i64 {
  let value: v128;
  if (kind == 0) value = escapedStatic[lane];
  else if (kind == 1) value = escapedDynamic.at(lane);
  else if (kind == 2) value = unchecked(escapedStatic[lane]);
  else if (kind == 3) {
    escapedDynamic[5] = i64x2.splat(73);
    value = escapedDynamic[lane];
  } else {
    return escapedDynamic.reduce<i64>((sum, element) =>
      sum + i64x2.extract_lane(element, 1), 0);
  }
  return i64x2.extract_lane(value, 1);
}

function compareVectorKey(a: v128, b: v128): i32 {
  const key = i32x4.extract_lane(a, 0) - i32x4.extract_lane(b, 0);
  return key != 0 ? key : i32x4.extract_lane(a, 1) - i32x4.extract_lane(b, 1);
}

export function sortVectorCollection(dst: usize, len: i32, fixed: bool): void {
  if (fixed) {
    const values = new StaticArray<v128>(len);
    for (let i = 0; i < len; ++i)
      if (i % 3 != 1) values[i] = i32x4((i * 11 % 13) - 6, i + 1, 2, 3);
    values.sort(compareVectorKey);
    for (let i = 0; i < len; ++i) v128.store(dst + (usize(i) << 4), values[i]);
  } else {
    const values = new Array<v128>(len);
    for (let i = 0; i < len; ++i)
      if (i % 3 != 1) values[i] = i32x4((i * 11 % 13) - 6, i + 1, 2, 3);
    values.sort(compareVectorKey);
    for (let i = 0; i < len; ++i) v128.store(dst + (usize(i) << 4), values[i]);
  }
}
class CollectionObject {}
export function readEmptyReference(): bool {
  return new Array<CollectionObject>(2)[0] instanceof CollectionObject;
}

export function arrayScalars(x: f64, y: i32): f64 {
  const doubles: f64[] = [x];
  const words: StaticArray<u8> = [u8(y)];
  return doubles[0] + words[0];
}

import { Child, Pair, ReadonlyPair } from "./generic-fields";
export function genericFieldDefault(value: i64): i64 {
  const box = new Child<DefaultVector>();
  const old = box.replace(i64x2.splat(value));
  const fixed = new ReadonlyPair<DefaultVector>(box.first);
  return i64x2.extract_lane(old, 1) + i64x2.extract_lane(box.initial, 0)
    + i64x2.extract_lane(fixed.previous, 1);
}
export function ordinaryGenericFields(): i32 {
  const boxed = new Pair<i32>();
  const nullable = new Pair<CollectionObject | null>();
  return boxed.initial + boxed.replace(7) + boxed.first + i32(nullable.initial == null);
}

function fillRange(data: StaticArray<v128>, start: i32, end: i32): StaticArray<v128> {
  return data.reverse().fill(i64x2(13, 21), start, end);
}

export function chainedRecords(start: i32, end: i32): i64 {
  const records = new StaticArray<v128>(4).fill(i64x2(3, 5));
  const changed = fillRange(records, start, end).copyWithin(1, 3).reverse();
  changed[1] = i64x2(37, 41);
  const ptr = changetype<usize>(records);
  let hash: i64 = 0;
  for (let i = 0; i < 8; i++) hash = hash * 31 + load<i64>(ptr + (usize(i) << 3));
  return hash;
}

let escapedRecords: StaticArray<v128> | null;
export function escapeChain(): i64 {
  const records = new StaticArray<v128>(4);
  escapedRecords = records.fill(i64x2(13, 21)).reverse();
  escapedRecords![1] = i64x2(37, 41);
  return i64x2.extract_lane(records.at(1), 1);
}

import { exchangeLast } from "./imported-defaults";
import { Block as ImportedBlock } from "./vector-alias";

namespace ImportedDefaults {
  export let current: ImportedBlock;
}
class ImportedState {
  static previous: ImportedBlock;
}
export function exchangeImportedDefaults(value: i64): i64 {
  const sum = i64x2.extract_lane(ImportedDefaults.current, 0)
    + i64x2.extract_lane(ImportedState.previous, 1);
  ImportedState.previous = ImportedDefaults.current;
  ImportedDefaults.current = i64x2.splat(value);
  return sum + i64x2.extract_lane(exchangeLast(i64x2.splat(value)), 0);
}

export function reassignedBuffer(replace: bool): i64 {
  const first = new StaticArray<v128>(2);
  first[1] = i64x2(3, 17);
  let current = first;
  if (replace) {
    current = allocateVectors(2);
    current[1] = i64x2(5, 29);
  }
  __collect();
  return load<i64>(changetype<usize>(current) + 24);
}

export function escapingAssignment(): i64 {
  const first = new StaticArray<v128>(1);
  let current = first;
  escapedRecords = (current = new StaticArray<v128>(2));
  current[1] = i64x2(1, 33);
  return i64x2.extract_lane(escapedRecords![1], 1);
}

function chooseBuffer(which: i32, first: StaticArray<v128>): StaticArray<v128> {
  return which < 1 ? first : (which == 1 ? new StaticArray<v128>(2) : new StaticArray<v128>(3));
}

export function conditionalBuffer(which: i32): i64 {
  const first = new StaticArray<v128>(1);
  const buffer = which < 0 ? first : chooseBuffer(which, first);
  const i = buffer.length - 1;
  buffer[i] = i64x2(7, 43 + i);
  return load<i64>(changetype<usize>(buffer) + (usize(i) << 4) + 8);
}

export function conditionalEscape(external: bool): i32 {
  const buffer = external ? escapingFactory() : new StaticArray<v128>(1);
  if (!external) buffer[0] = i32x4.splat(51);
  return publicBufferReader(buffer);
}

export function partialOffset(ptr: usize, kind: i32): i32 {
  if (kind == 0) return v128.extract_lane<u16>(v128.load_splat<u16>(ptr, 8), 7);
  if (kind == 1) return v128.extract_lane<i16>(v128.load_ext<i8>(ptr, 8), 7);
  if (kind == 2) return v128.extract_lane<i32>(v128.load_zero<i32>(ptr, 8), 0);
  const value = v128.splat<i16>(1234);
  if (kind == 3) return v128.extract_lane<i16>(v128.load_lane<i16>(ptr, value, 2, 8), 2);
  v128.store_lane<i16>(ptr, value, 2, 8);
  return 1234;
}
