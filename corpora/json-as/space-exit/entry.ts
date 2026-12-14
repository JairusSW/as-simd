export function wide(start: usize, end: usize): usize {
  return skipCursorSpaces(start, end);
}

export function afterNewline(start: usize, end: usize): usize {
  return skipCursorSpaces<bool>(start, end);
}

export function residual(start: usize, end: usize): usize {
  return skipCursorSpaces<bool, i32, bool>(start, end);
}

export function raw(start: usize, end: usize): usize {
  return skipRawAfterLineFeed(start, end);
}
