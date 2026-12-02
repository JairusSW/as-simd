export { copyVectorWords as copy } from "./fallback";
import { V128Fallback } from "./value";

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
