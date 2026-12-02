export { copyVectorWords as copy } from "./fallback";
import { V128Fallback, zeroVector } from "./value";
export { zeroVector };

@inline export function isVector<T>(): bool {
  return isManaged<T>() && idof<T>() == idof<V128Fallback>();
}

@inline export function vectorLoad<T>(ptr: usize, offset: usize = 0, align: usize = 1): T {
  if (isManaged<T>()) return changetype<T>(V128Fallback.load(ptr, offset, align));
  unreachable();
}

@inline export function vectorStore<T>(ptr: usize, value: T, offset: usize = 0, align: usize = 1): void {
  if (isManaged<T>()) V128Fallback.store(ptr, changetype<V128Fallback>(value), offset, align);
  else unreachable();
}

@inline export function size<T>(): usize {
  return isVector<T>() ? 16 : sizeof<T>();
}

@inline export function alignment<T>(): usize {
  return isVector<T>() ? 4 : alignof<T>();
}

// Separate value forms let asc infer T and evaluate the argument once.
@inline export function vectorValue<T>(value: T): bool {
  return isVector<T>();
}

@inline export function referenceType<T>(): bool {
  return isReference<T>() && !isVector<T>();
}

@inline export function referenceValue<T>(value: T): bool {
  return referenceType<T>();
}

@inline export function managedType<T>(): bool {
  return isManaged<T>() && !isVector<T>();
}

@inline export function managedValue<T>(value: T): bool {
  return managedType<T>();
}

import { v128_swar } from "./fallback";

@inline export function countLoadedSigns<T>(ptr: usize, offset: usize = 0, align: usize = 1): i32 {
  const lo = v128_swar.load(ptr, offset, align);
  const hi = v128_swar.take_hi();
  const sign: u64 = sizeof<T>() == 1 ? 0x8080808080808080
    : sizeof<T>() == 2 ? 0x8000800080008000
    : sizeof<T>() == 4 ? 0x8000000080000000 : 0x8000000000000000;
  return i32(popcnt((lo & sign) | ((hi & sign) >> 1)));
}

// Unwritten elements of a reference-backed fallback collection contain null.
// A native vector array exposes 128 zero bits when that element is read.
@inline export function collectionLoad<T>(ptr: usize): T {
  const value = load<T>(ptr);
  if (isVector<T>()) {
    if (!changetype<usize>(value)) return changetype<T>(zeroVector);
  }
  return value;
}


// Generated JS bindings lift each element directly from Wasm memory. Give
// unwritten lanes the same zero value that collectionLoad returns inside Wasm.
export function bindingVectors(values: StaticArray<V128Fallback>): StaticArray<V128Fallback> {
  const ptr = changetype<usize>(values);
  for (let i = 0; i < values.length; ++i) {
    if (!load<usize>(ptr + (usize(i) << alignof<usize>())))
      unchecked(values[i] = zeroVector);
  }
  return values;
}
