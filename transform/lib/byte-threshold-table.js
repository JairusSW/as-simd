export function byteThresholdTable(m, set, get, maskOnly) {
    for (let rotation = 0; rotation < 16; rotation++) {
        const biases = [];
        for (let row = 0; row < 16; row++) {
            const first = (row * 16 - rotation) & 255;
            const initial = set[first];
            let edge = 1;
            while (edge < 16 && set[(first + edge) & 255] === initial)
                edge++;
            let end = edge;
            while (end < 16 && set[(first + end) & 255] !== initial)
                end++;
            if (end !== 16)
                break;
            biases.push(((initial ? 0 : 128) - first - edge) & 255);
        }
        if (biases.length !== 16)
            continue;
        const key = rotation
            ? m.i8x16.add(get(), m.v128.const(Array(16).fill(rotation)))
            : get();
        const bias = m.i8x16.swizzle(m.v128.const(biases), m.i8x16.shr_u(key, m.i32.const(4)));
        const classified = m.i8x16.add(get(), bias);
        return maskOnly
            ? classified
            : m.i8x16.lt_s(classified, m.v128.const(Array(16).fill(0)));
    }
    return 0;
}
