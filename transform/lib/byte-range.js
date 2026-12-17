export function classifyByteRange(m, set, get, nativeUnsigned = false) {
    let mask = 255;
    for (let bit = 1; bit <= 128; bit <<= 1) {
        if (set.every((on, i) => on === set[i ^ bit]))
            mask ^= bit;
    }
    const constant = (n) => m.v128.const(Array(16).fill(n & 255));
    const input = () => mask === 255 ? get() : m.v128.and(get(), constant(mask));
    let members = set.map((on, i) => on && (i & mask) === i);
    let size = members.filter(Boolean).length;
    if (!size || !mask)
        return constant(set[0] ? 255 : 0);
    if (size === 1)
        return m.i8x16.eq(input(), constant(members.indexOf(true)));
    const rangeStart = (values, count) => {
        const first = values.findIndex((on, i) => on && !values[(i - 1) & 255]);
        if (first < 0)
            return -1;
        for (let i = 1; i < count; i++)
            if (!values[(first + i) & 255])
                return -1;
        return first;
    };
    let start = rangeStart(members, size);
    if (start < 0 && mask !== 255) {
        mask = 255;
        members = set;
        size = members.filter(Boolean).length;
        start = rangeStart(members, size);
    }
    if (start < 0)
        return 0;
    if (nativeUnsigned) {
        if (start === 0)
            return m.i8x16.lt_u(input(), constant(size));
        if (start + size === 256)
            return m.i8x16.ge_u(input(), constant(start));
    }
    const bias = (128 - start) & 255;
    const shifted = bias ? m.i8x16.add(input(), constant(bias)) : input();
    return m.i8x16.lt_s(shifted, constant(size - 128));
}
export function classifyFoldedRanges(m, set, get) {
    for (let bit = 128; bit; bit >>>= 1) {
        const paired = set.map((on, i) => on && set[i ^ bit]);
        const rest = set.map((on, i) => on && !paired[i]);
        if (!paired.some(Boolean) || !rest.some(Boolean))
            continue;
        const first = classifyByteRange(m, paired, get);
        if (!first)
            continue;
        const second = classifyByteRange(m, rest, get);
        if (second)
            return m.v128.or(first, second);
    }
    return 0;
}
export function rotatedByteSet(members, maxExtra = 1) {
    const count = members.length;
    const bits = Math.floor(Math.log2(count));
    const size = 2 ** bits;
    if (size < 4 || size > 16 || count - size > maxExtra)
        return;
    const omitted = [];
    function search(start, left) {
        if (left) {
            for (let i = start; i <= count - left; ++i) {
                omitted.push(i);
                const match = search(i + 1, left - 1);
                if (match)
                    return match;
                omitted.pop();
            }
            return;
        }
        const core = omitted.length ? members.filter((_, i) => !omitted.includes(i)) : members;
        for (const base of core) {
            let varying = core.reduce((mask, byte) => mask | ((byte - base) & 255), 0);
            const fixed = 255 ^ varying;
            for (let i = 0; i < bits; i++)
                varying &= varying - 1;
            if (varying !== 0)
                continue;
            return { base, fixed, extras: omitted.map(i => members[i]) };
        }
        return undefined;
    }
    return search(0, count - size);
}
export function classifyRotatedByteSet(m, members, get) {
    const pattern = rotatedByteSet(members);
    if (!pattern)
        return 0;
    const { base, fixed, extras: [extra] } = pattern;
    const constant = (n) => m.v128.const(Array(16).fill(n & 255));
    const input = base ? m.i8x16.sub(get(), constant(base)) : get();
    const test = m.i8x16.eq(m.v128.and(input, constant(fixed)), constant(0));
    return extra === undefined ? test : m.v128.or(test, m.i8x16.eq(get(), constant(extra)));
}
