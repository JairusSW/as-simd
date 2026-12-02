// This module is also used by scalar callers and never mentions a vector type.
export function byType<T>(): i32 {
  return i32(isVector<T>()) | (i32(isManaged<T>()) << 1) | (i32(isReference<T>()) << 2);
}

export function byValue<T>(value: T): i32 {
  return i32(isVector(value)) | (i32(isManaged(value)) << 1) | (i32(isReference(value)) << 2);
}
