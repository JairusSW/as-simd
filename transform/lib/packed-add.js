export function packedAdd32(words, carry) {
    const low = words.map((word) => `u32(${word})`).join(" + ");
    if (!carry) {
        const high = words
            .map((word) => `(${word} & 0xffffffff00000000)`)
            .join(" + ");
        return `u64(${low}) | (${high})`;
    }
    const widened = words.map((word) => `(${word} & 0xffffffff)`).join(" + ");
    return `(${words.join(" + ")}) - ((${widened}) & 0xffffffff00000000)`;
}
