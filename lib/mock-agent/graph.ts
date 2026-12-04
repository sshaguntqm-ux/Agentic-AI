// Ordering by dependencies. Pure functions.

/**
 * Orders items 0..n-1 so that each comes after everything it depends on, otherwise
 * keeping the given order. Returns the items of a cycle if there is one.
 */
export function dependencyOrder(dependencies: number[][]): { order: number[] } | { cycle: number[] } {
  const order: number[] = [];
  const done = new Set<number>();
  const path: number[] = [];

  function visit(item: number): number[] | null {
    if (done.has(item)) return null;
    const seen = path.indexOf(item);
    if (seen >= 0) return [...path.slice(seen), item];
    path.push(item);
    for (const needed of dependencies[item]) {
      const cycle = visit(needed);
      if (cycle) return cycle;
    }
    path.pop();
    done.add(item);
    order.push(item);
    return null;
  }

  for (let item = 0; item < dependencies.length; item++) {
    const cycle = visit(item);
    if (cycle) return { cycle };
  }
  return { order };
}
