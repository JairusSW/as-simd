export function windowShifts(taps, tapStride, seedTaps) {
    const sizes = [taps];
    while (sizes[0] > seedTaps)
        sizes.unshift(Math.max(seedTaps, Math.ceil(sizes[0] / 2)));
    return sizes.slice(1).map((size, i) => (size - sizes[i]) * tapStride);
}
