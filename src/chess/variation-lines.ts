export interface VariationLineLike {
  id: string;
  moves: readonly string[];
}

function isCoveredBy(longer: readonly string[], shorter: readonly string[]): boolean {
  const memo = new Map<string, boolean>();

  const visit = (longIndex: number, shortIndex: number): boolean => {
    const key = `${longIndex}:${shortIndex}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let result: boolean;
    if (longIndex === longer.length) {
      result = shortIndex === shorter.length;
    } else if (shortIndex === shorter.length) {
      const remaining = longer.length - longIndex;
      result = remaining % 2 === 0 && longIndex % 2 === 1;
    } else if (longer[longIndex] === shorter[shortIndex]) {
      result = visit(longIndex + 1, shortIndex + 1);
    } else if (longIndex % 2 === 1 && longIndex + 1 < longer.length) {
      result = visit(longIndex + 2, shortIndex);
    } else {
      result = false;
    }

    memo.set(key, result);
    return result;
  };

  return visit(0, 0);
}

/**
 * Drops variations that only repeat a continuation from a longer line after an
 * optional opponent interposition plus the solver's reply. The longer line is
 * kept because it contains every solver move from the shorter one.
 */
export function pruneInterpositionDuplicates<T extends VariationLineLike>(
  lines: readonly T[],
): T[] {
  return lines.filter((line, index) => {
    return !lines.some((other, otherIndex) => {
      if (otherIndex === index) return false;
      if (!isCoveredBy(other.moves, line.moves)) return false;
      const identical = isCoveredBy(line.moves, other.moves);
      return !identical || otherIndex < index;
    });
  });
}
