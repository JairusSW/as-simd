// "native" opts into the compiler process architecture for same-host builds.
export function simdTarget(): string | undefined {
  const target = process.env["AS_SIMD_TARGET"];
  return target === "native" ? process.arch : target;
}
