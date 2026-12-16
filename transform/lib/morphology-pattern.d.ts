export declare function morphologyInputs<T extends string | number>(groups: readonly ReadonlySet<T>[]): readonly [T, T, T, T, T] | undefined;
export declare function factoredMorphology<T>([a, b, c, d, e]: readonly [T, T, T, T, T], inner: (a: T, b: T) => T, outer: (a: T, b: T) => T, pivot?: T): T;
