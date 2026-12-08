import { describe, expect, it } from "vitest";
import { reciprocalRankFusion } from "../../src/retrieval/rrf.ts";

const list = (...ids: string[]) => ({ items: ids.map((id) => ({ id, item: id })) });

describe("reciprocalRankFusion", () => {
  it("sums 1 / (k + rank) across lists", () => {
    const fused = reciprocalRankFusion([list("a", "b", "c"), list("b", "d")], 60);
    const byId = Object.fromEntries(fused.map((f) => [f.id, f]));
    expect(byId.b?.score).toBeCloseTo(1 / 62 + 1 / 61);
    expect(byId.a?.score).toBeCloseTo(1 / 61);
    expect(byId.d?.score).toBeCloseTo(1 / 62);
    expect(byId.b?.ranks).toEqual([2, 1]);
    expect(byId.c?.ranks).toEqual([3, null]);
    expect(fused[0]?.id).toBe("b");
  });

  it("ranks an item found by both lists above items found by one", () => {
    const fused = reciprocalRankFusion([list("x", "shared"), list("y", "shared")]);
    expect(fused.map((f) => f.id)).toEqual(["shared", "x", "y"]);
  });

  it("breaks score ties by best single rank, then by id", () => {
    // a: ranks (1, -), b: ranks (-, 1) -> equal score, equal best rank -> id order.
    expect(reciprocalRankFusion([list("b"), list("a")]).map((f) => f.id)).toEqual(["a", "b"]);
  });

  it("applies list weights", () => {
    const fused = reciprocalRankFusion([{ ...list("a"), weight: 2 }, list("b")], 0);
    expect(fused.map((f) => [f.id, f.score])).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
  });

  it("counts a duplicate within one list only at its first rank", () => {
    const fused = reciprocalRankFusion([list("a", "a", "b")], 60);
    expect(fused.find((f) => f.id === "a")?.score).toBeCloseTo(1 / 61);
    expect(fused.find((f) => f.id === "b")?.ranks).toEqual([2]);
  });

  it("handles empty input and rejects a negative k", () => {
    expect(reciprocalRankFusion([])).toEqual([]);
    expect(reciprocalRankFusion([list(), list()])).toEqual([]);
    expect(() => reciprocalRankFusion([list("a")], -1)).toThrow();
  });
});
