import {
  CommonFlags,
  DecoratorKind,
  FunctionDeclaration,
  NamespaceDeclaration,
  Source,
  Statement,
} from "assemblyscript/dist/assemblyscript.js";

type Recipe = { args: string[]; body: string; generic?: boolean };
const unary = (expression: string, generic = false): Recipe => ({
  args: ["a"],
  body: "return " + expression + ";",
  generic,
});
const binary = (expression: string, generic = false): Recipe => ({
  args: ["a", "b"],
  body: "return " + expression + ";",
  generic,
});
const ternary = (expression: string, generic = false): Recipe => ({
  args: ["a", "b", "c"],
  body: "return " + expression + ";",
  generic,
});
const select: Recipe = {
  args: ["a", "b", "m"],
  body: "return v128.bitselect(a, b, m);",
};
const floatRecipe = (recipe: Recipe): Recipe => ({
  ...recipe,
  body: 'if (!isFloat<T>()) ERROR("Expected f32 or f64"); ' + recipe.body,
});
const products = `
  const lo = i16x8.extmul_low_i8x16_s(a, b);
  const hi = i16x8.extmul_high_i8x16_s(a, b);
`;
const pairwiseReduction = `
  const even = i32x4.shuffle(left, right, 0, 2, 4, 6);
  const odd = i32x4.shuffle(left, right, 1, 3, 5, 7);
  return i32x4.add(i32x4.add(even, odd), c);
`;
const dotAddSchedules = {
  parity: `
    const evenA = i16x8.shr_s(i16x8.shl(a, 8), 8);
    const evenB = i16x8.shr_s(i16x8.shl(b, 8), 8);
    const oddA = i16x8.shr_s(a, 8);
    const oddB = i16x8.shr_s(b, 8);
    const even = i32x4.dot_i16x8_s(evenA, evenB);
    const odd = i32x4.dot_i16x8_s(oddA, oddB);
    return i32x4.add(i32x4.add(even, odd), c);
  `,
  halves: `
    const left = i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_s(a), i16x8.extend_low_i8x16_s(b));
    const right = i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_s(a), i16x8.extend_high_i8x16_s(b));
    ${pairwiseReduction}
  `,
  portable: `
    ${products}
    const left = i32x4.extadd_pairwise_i16x8_s(lo);
    const right = i32x4.extadd_pairwise_i16x8_s(hi);
    ${pairwiseReduction}
  `,
};
export type RelaxedDotSchedule = keyof typeof dotAddSchedules;

// Choose the WebAssembly deterministic projection. Keep signed products in
// halfwords, and widen before summing when the result is a dword.
const recipes = new Map<string, Recipe>([
  ["v128.relaxed_swizzle", binary("i8x16.swizzle(a, b)")],
  ["v128.relaxed_trunc", unary("v128.trunc_sat<T>(a)", true)],
  ["v128.relaxed_trunc_zero", unary("v128.trunc_sat_zero<T>(a)", true)],
  [
    "v128.relaxed_madd",
    floatRecipe(ternary("v128.add<T>(v128.mul<T>(a, b), c)", true)),
  ],
  [
    "v128.relaxed_nmadd",
    floatRecipe(ternary("v128.sub<T>(c, v128.mul<T>(a, b))", true)),
  ],
  [
    "v128.relaxed_laneselect",
    {
      ...select,
      generic: true,
      body:
        'if (!isInteger<T>() || isBoolean<T>()) ERROR("Expected an integer lane type"); ' +
        select.body,
    },
  ],
  ["v128.relaxed_min", floatRecipe(binary("v128.min<T>(a, b)", true))],
  ["v128.relaxed_max", floatRecipe(binary("v128.max<T>(a, b)", true))],
  ["v128.relaxed_q15mulr", binary("v128.q15mulr_sat<T>(a, b)", true)],
  [
    "v128.relaxed_dot",
    {
      args: ["a", "b"],
      generic: true,
      body: `
      if (!isInteger<T>() || !isSigned<T>() || sizeof<T>() != 2) ERROR("Expected i16");
      ${products}
      return i16x8.add(
        i16x8.shuffle(lo, hi, 0, 2, 4, 6, 8, 10, 12, 14),
        i16x8.shuffle(lo, hi, 1, 3, 5, 7, 9, 11, 13, 15)
      );
    `,
    },
  ],
  ["i8x16.relaxed_swizzle", binary("v128.relaxed_swizzle(a, b)")],
  ["i16x8.relaxed_q15mulr_s", binary("v128.relaxed_q15mulr<i16>(a, b)")],
  ["i16x8.relaxed_dot_i8x16_i7x16_s", binary("v128.relaxed_dot<i16>(a, b)")],
  [
    "i32x4.relaxed_dot_i8x16_i7x16_add_s",
    ternary("v128.relaxed_dot_add<i32>(a, b, c)"),
  ],
]);
for (const lane of ["i8x16", "i16x8", "i32x4", "i64x2"])
  recipes.set(lane + ".relaxed_laneselect", select);
for (const [lane, type] of [
  ["f32x4", "f32"],
  ["f64x2", "f64"],
]) {
  for (const op of ["madd", "nmadd"])
    recipes.set(
      lane + ".relaxed_" + op,
      ternary(`v128.relaxed_${op}<${type}>(a, b, c)`),
    );
  for (const op of ["min", "max"])
    recipes.set(
      lane + ".relaxed_" + op,
      binary(`v128.relaxed_${op}<${type}>(a, b)`),
    );
}
for (const [suffix, type] of [
  ["s", "i32"],
  ["u", "u32"],
]) {
  recipes.set(
    "i32x4.relaxed_trunc_f32x4_" + suffix,
    unary(`v128.relaxed_trunc<${type}>(a)`),
  );
  recipes.set(
    "i32x4.relaxed_trunc_f64x2_" + suffix + "_zero",
    unary(`v128.relaxed_trunc_zero<${type}>(a)`),
  );
}

/** Give the standard declarations bodies only when their feature is unavailable.
 * ASC still resolves calls and type arguments normally, including shadowed names. */
export function lowerRelaxedBuiltins(
  source: Source,
  parse: (text: string) => Statement,
  dotSchedule: RelaxedDotSchedule,
): void {
  for (const namespace of source.statements) {
    if (!(namespace instanceof NamespaceDeclaration)) continue;
    for (const declaration of namespace.members) {
      if (
        !(declaration instanceof FunctionDeclaration) ||
        declaration.body ||
        !declaration.decorators?.some(
          (decorator) => decorator.decoratorKind === DecoratorKind.Builtin,
        )
      )
        continue;
      const name = namespace.name.text + "." + declaration.name.text;
      const recipe =
        name === "v128.relaxed_dot_add"
          ? {
              args: ["a", "b", "c"],
              generic: true,
              body: `
          if (!isInteger<T>() || !isSigned<T>() || sizeof<T>() != 4) ERROR("Expected i32");
          ${dotAddSchedules[dotSchedule]}
        `,
            }
          : recipes.get(name);
      if (!recipe) continue;
      const parameters = recipe.args.map((arg) => arg + ": v128").join(", ");
      const fallback = parse(
        `@inline function ${declaration.name.text}${recipe.generic ? "<T>" : ""}(${parameters}): v128 { ${recipe.body} }`,
      ) as FunctionDeclaration;
      declaration.flags &= ~(CommonFlags.Declare | CommonFlags.Ambient);
      declaration.decorators = fallback.decorators;
      declaration.signature = fallback.signature;
      declaration.body = fallback.body;
    }
  }
}
