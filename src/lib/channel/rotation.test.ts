import { describe, it, expect } from "vitest";
import { pickNext, pickVisual } from "@/lib/channel/rotation";
import type { LibraryItem, VisualItem } from "@/lib/channel/types";

function item(id: string, last: string | null, status: LibraryItem["status"] = "approved", weight = 1): LibraryItem {
  return { id, kind: "educational", body: id, status, button_set: null, weight, last_posted_at: last, times_posted: 0 };
}

describe("pickNext", () => {
  it("returns null when the pool is empty", () => {
    expect(pickNext([], 4)).toBeNull();
  });
  it("prefers a never-posted item (exploration)", () => {
    const picked = pickNext([item("a", "2026-06-01T00:00:00Z"), item("b", null)], 4);
    expect(picked?.id).toBe("b");
  });
  it("picks the least-recently-posted eligible item with no scores", () => {
    const picked = pickNext([
      item("a", "2026-06-03T00:00:00Z"),
      item("b", "2026-06-01T00:00:00Z"),
      item("c", "2026-06-02T00:00:00Z"),
    ], 1);
    expect(picked?.id).toBe("b");
  });
  it("ignores non-approved items", () => {
    const picked = pickNext([item("a", null, "draft"), item("b", "2026-06-01T00:00:00Z")], 4);
    expect(picked?.id).toBe("b");
  });
  it("avoids the most-recent N, falling back to oldest if all are excluded", () => {
    const picked = pickNext([
      item("a", "2026-06-05T00:00:00Z"),
      item("b", "2026-06-04T00:00:00Z"),
    ], 2);
    expect(picked?.id).toBe("b");
  });
  it("exploits the highest engagement score when all have been posted", () => {
    const items = [
      item("a", "2026-06-03T00:00:00Z"),
      item("b", "2026-06-02T00:00:00Z"),
      item("c", "2026-06-01T00:00:00Z"),
    ];
    // c is least-recent (LRU would pick it) but b has the best engagement.
    const picked = pickNext(items, 1, { a: 0.1, b: 0.9, c: 0.5 });
    expect(picked?.id).toBe("b");
  });
});

function visual(id: string, last: string | null, status: VisualItem["status"] = "active", tag: string | null = null): VisualItem {
  return { id, image_url: `${id}.png`, media_type: "image", tag, status, last_used_at: last, times_used: 0 };
}

describe("pickVisual", () => {
  it("returns null when there are no active visuals", () => {
    expect(pickVisual([], 2)).toBeNull();
    expect(pickVisual([visual("a", null, "retired")], 2)).toBeNull();
  });
  it("prefers a never-used visual", () => {
    expect(pickVisual([visual("a", "2026-06-01T00:00:00Z"), visual("b", null)], 2)?.id).toBe("b");
  });
  it("picks least-recently-used and avoids the recent N", () => {
    const picked = pickVisual([
      visual("a", "2026-06-03T00:00:00Z"),
      visual("b", "2026-06-01T00:00:00Z"),
      visual("c", "2026-06-02T00:00:00Z"),
    ], 1);
    expect(picked?.id).toBe("b");
  });
});

describe("pickVisual — feature matching", () => {
  const pool = [
    visual("gen1", null, "active", "generic"),
    visual("ind1", null, "active", "indicators"),
    visual("crs1", null, "active", "course"),
  ];
  it("prefers a visual tagged for the post's feature", () => {
    expect(pickVisual(pool, 4, "indicators")?.id).toBe("ind1");
    expect(pickVisual(pool, 4, "course")?.id).toBe("crs1");
  });
  it("falls back to generic when the feature has no artwork", () => {
    expect(pickVisual(pool, 4, "signals")?.id).toBe("gen1");
  });
  it("falls back to the whole pool when there is no generic either", () => {
    const noGeneric = [visual("ind1", null, "active", "indicators")];
    expect(pickVisual(noGeneric, 4, "signals")?.id).toBe("ind1");
  });
  it("ignores tags when no preference is given", () => {
    expect(pickVisual(pool, 4)).not.toBeNull();
  });
});

describe("pickNext — advertising weight", () => {
  const HOUR = 3_600_000;
  const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

  it("a heavier post wins over an equally-stale lighter one", () => {
    const items = [item("light", ago(10), "approved", 1), item("heavy", ago(10), "approved", 4)];
    expect(pickNext(items, 0)?.id).toBe("heavy");
  });

  it("but a light post still wins once it is sufficiently overdue (never starved)", () => {
    // light: 100h x1 = 100 ; heavy: 10h x4 = 40
    const items = [item("light", ago(100), "approved", 1), item("heavy", ago(10), "approved", 4)];
    expect(pickNext(items, 0)?.id).toBe("light");
  });

  it("engagement still breaks ties within the same weight", () => {
    const items = [item("dull", ago(10), "approved", 3), item("popular", ago(10), "approved", 3)];
    expect(pickNext(items, 0, { dull: 0.0, popular: 2.0 })?.id).toBe("popular");
  });

  it("treats a missing weight as 1 rather than starving the post", () => {
    const noW = { ...item("nw", ago(50)), weight: undefined } as unknown as LibraryItem;
    expect(pickNext([noW, item("w1", ago(10), "approved", 1)], 0)?.id).toBe("nw");
  });
});
