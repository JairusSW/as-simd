// The consumer chooses the element type of each specialization.
export class Pair<T> {
  first: T;
  initial: T = this.first;

  replace(value: T): T {
    const before = this.first;
    this.first = value;
    return before;
  }
}

export class Child<T> extends Pair<T> {}

export class ReadonlyPair<T> {
  readonly previous: T;
  constructor(readonly current: T) {
    this.previous = this.current;
  }
}
