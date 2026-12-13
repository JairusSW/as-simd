export function narrowRightShift(width, count, signedInput, signedShift, signedResult) {
    if (count < 0)
        return;
    if (signedInput) {
        if (signedResult && (signedShift || count === 0))
            return Math.min(count, width - 1);
    }
    else if (count < width && (!signedResult || count > 0)) {
        return count;
    }
    return undefined;
}
