/** A narrow lane can represent the full result of these widened right shifts. */
export function narrowRightShift(
  width: number, count: number, signedInput: boolean, signedShift: boolean, signedResult: boolean,
): number | undefined {
  if (count < 0) return;
  if (signedInput) {
    if (signedResult && (signedShift || count === 0)) return Math.min(count, width - 1);
  } else if (count < width && (!signedResult || count > 0)) {
    return count;
  }
  return undefined;
}
