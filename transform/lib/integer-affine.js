export function integerAffine(outer, read) {
    const { width } = outer;
    const stages = [outer];
    let input = outer.input;
    for (let depth = 1; depth < 32; depth++) {
        const stage = read(input);
        if (!stage || stage.width !== width)
            break;
        stages.push(stage);
        input = stage.input;
    }
    if (stages.length < 2)
        return;
    const multipliers = [], biases = [];
    for (let lane = 0; lane < outer.constants.length; lane++) {
        let multiplier = 1n, bias = 0n;
        for (let j = stages.length - 1; j >= 0; j--) {
            const { op, constants } = stages[j];
            const constant = constants[lane];
            switch (op) {
                case "add":
                    bias += constant;
                    break;
                case "sub":
                    bias -= constant;
                    break;
                case "rsub":
                    multiplier = -multiplier;
                    bias = constant - bias;
                    break;
                case "shift":
                case "mul":
                    multiplier *= constant;
                    bias *= constant;
                    break;
            }
            multiplier = BigInt.asUintN(width, multiplier);
            bias = BigInt.asUintN(width, bias);
        }
        multipliers.push(multiplier);
        biases.push(bias);
    }
    const factor = multipliers[0];
    const uniform = multipliers.every((value) => value === factor);
    const scale = !uniform
        ? "mul"
        : factor === 0n
            ? "zero"
            : factor === 1n
                ? "identity"
                : factor === (1n << BigInt(width)) - 1n
                    ? "negate"
                    : (factor & (factor - 1n)) === 0n
                        ? "shift"
                        : "mul";
    const biased = biases.some((value) => value !== 0n);
    const cost = scale === "negate"
        ? 1
        : Number(scale === "mul" || scale === "shift") + Number(biased);
    return {
        input,
        width,
        multipliers,
        biases,
        biased,
        scale,
        cost,
        stages: stages.length,
        multiplies: stages.some((stage) => stage.op === "mul"),
    };
}
