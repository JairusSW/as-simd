// "native" opts into the compiler process architecture for same-host builds.
export function simdTarget(): string | undefined {
  const target = process.env["AS_SIMD_TARGET"];
  return target === "native" ? process.arch : target;
}

// Native checksum schedules were measured on both x64 and arm64.
// The SIMD-free checksum schedules have only been qualified on x64.
export function checksumScheduleEnabled(setting: string | undefined, vector: boolean): boolean {
  if (setting === "0" || setting === "1") return setting === "1";
  const target = simdTarget();
  return target === "x64" || (vector && (target === undefined || target === "arm64"));
}
