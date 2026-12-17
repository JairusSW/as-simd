export function crossSignSaturation(ops, width, add, signedResult, a, signedA, b, signedB, unsignedClamp = false) {
    const top = 1 << (width - 1);
    const center = (value) => ops.xor(value, ops.splat(top));
    if (signedA === signedB) {
        if (signedResult === signedA)
            return;
        if (!add)
            return signedResult ? ops.subSigned(center(a), center(b)) :
                ops.subUnsigned(center(a), center(b));
        if (signedResult)
            return ops.minUnsigned(ops.addUnsigned(a, b), ops.splat(top - 1));
        if (unsignedClamp) {
            const plusOne = ops.subUnsigned(center(a), ops.xor(b, ops.splat(top - 1)));
            return ops.subUnsigned(plusOne, ops.splat(1));
        }
        return;
    }
    if (signedResult) {
        if (add)
            return center(ops.addUnsigned(signedA ? center(a) : a, signedB ? center(b) : b));
        if (signedA)
            return center(ops.subUnsigned(center(a), b));
        const opposite = ops.xor(b, ops.splat(top - 1));
        return center(ops.addUnsigned(ops.addUnsigned(a, opposite), ops.splat(1)));
    }
    if (!add && signedA) {
        return ops.subUnsigned(ops.maxSigned(a, ops.splat(0)), b);
    }
    if (unsignedClamp) {
        if (add)
            return center(ops.addSigned(signedA ? a : center(a), signedB ? b : center(b)));
        return center(ops.subSigned(center(a), b));
    }
    return;
}
