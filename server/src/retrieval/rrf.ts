/**
 * Reciprocal rank fusion (Cormack, Clarke & Buettcher, SIGIR 2009).
 *
 * Each ranked list contributes weight / (k + rank) for every item it contains (rank is 1-based).
 * Only ranks matter, so lists with incomparable scores (cosine similarity, BM25) can be fused.
 * The constant k dampens the advantage of the very top ranks; 60 is the value from the paper.
 */

export interface RankedList<T> {
  items: readonly { id: string; item: T }[];
  weight?: number;
}

export interface FusedItem<T> {
  id: string;
  item: T;
  score: number;
  /** 1-based rank of the item in each input list, or null where it was absent. */
  ranks: (number | null)[];
}

export const DEFAULT_RRF_K = 60;

export function reciprocalRankFusion<T>(lists: readonly RankedList<T>[], k: number = DEFAULT_RRF_K): FusedItem<T>[] {
  if (!(k >= 0)) throw new Error("k must be a non-negative number");
  const fused = new Map<string, FusedItem<T>>();

  lists.forEach((list, listIndex) => {
    const weight = list.weight ?? 1;
    let rank = 0;
    const seen = new Set<string>();
    for (const { id, item } of list.items) {
      if (seen.has(id)) continue; // a duplicate within one list only counts at its best rank
      seen.add(id);
      rank += 1;
      let entry = fused.get(id);
      if (!entry) {
        entry = { id, item, score: 0, ranks: lists.map(() => null) };
        fused.set(id, entry);
      }
      entry.score += weight / (k + rank);
      entry.ranks[listIndex] = rank;
    }
  });

  const bestRank = (f: FusedItem<T>) => Math.min(...f.ranks.map((r) => r ?? Number.POSITIVE_INFINITY));
  return [...fused.values()].sort((a, b) => b.score - a.score || bestRank(a) - bestRank(b) || a.id.localeCompare(b.id));
}
