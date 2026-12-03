// "native" opts into the compiler process architecture for same-host builds.
export function simdTarget(): string | undefined {
  const target = process.env["AS_SIMD_TARGET"];
  return target === "native" ? process.arch : target;
}

// Keep target-specific rules opt-in on unqualified architectures.
export function targetScheduleEnabled(setting: string | undefined, portable: boolean): boolean {
  if (setting === "0" || setting === "1") return setting === "1";
  const target = simdTarget();
  return target === "x64" || (portable && (target === undefined || target === "arm64"));
}
