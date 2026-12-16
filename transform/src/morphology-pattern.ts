/** Find [a,b,c,d,e] for the overlapping triples abc, bcd and cde. */
export function morphologyInputs<T extends string | number>(groups: readonly ReadonlySet<T>[]):
  readonly [T, T, T, T, T] | undefined {
  const center = [...groups[0]].find(key => groups[1].has(key) && groups[2].has(key));
  if (center === undefined) return;
  const pairs = groups.map(group => [...group].filter(key => key !== center));
  const index = pairs.findIndex((pair, i) => pair.every(key => !pairs[(i + 1) % 3].includes(key)));
  if (index < 0) return;
  const left = pairs[index], right = pairs[(index + 1) % 3], middle = pairs[(index + 2) % 3];
  const a = left.find(key => !middle.includes(key)), b = left.find(key => middle.includes(key));
  const d = right.find(key => middle.includes(key)), e = right.find(key => !middle.includes(key));
  if (a === undefined || b === undefined || d === undefined || e === undefined) return;
  return [a, b, center, d, e];
}

/** For closing, inner is maximum and outer is minimum. Opening is the dual. */
export function factoredMorphology<T>([a, b, c, d, e]: readonly [T, T, T, T, T],
  inner: (a: T, b: T) => T, outer: (a: T, b: T) => T, pivot = d): T {
  return inner(inner(c, outer(a, pivot)), outer(b, inner(d, e)));
}
