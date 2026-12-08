/**
 * Retrieval metrics over section-level labels. `ranked[i]` lists the labeled sections that the
 * result at rank i + 1 belongs to (usually zero or one).
 */

/** Share of the relevant sections that appear anywhere in the top k results. */
export function recallAtK(relevant: ReadonlySet<string>, ranked: readonly (readonly string[])[], k: number): number {
  if (relevant.size === 0) return 0;
  const found = new Set<string>();
  for (const keys of ranked.slice(0, k)) for (const key of keys) if (relevant.has(key)) found.add(key);
  return found.size / relevant.size;
}

/** 1 / rank of the first relevant result, or 0 if none was retrieved. */
export function reciprocalRank(relevant: ReadonlySet<string>, ranked: readonly (readonly string[])[]): number {
  const index = ranked.findIndex((keys) => keys.some((key) => relevant.has(key)));
  return index === -1 ? 0 : 1 / (index + 1);
}

export function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length;
}
