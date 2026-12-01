import { describe, it, expect } from "vitest";
import { isWithinPostingWindow } from "@/lib/channel/schedule";

// The window is 08:00–24:00 Singapore time (UTC+8, no daylight saving).
describe("isWithinPostingWindow", () => {
  it("opens at 08:00 SGT (00:00 UTC)", () => {
    expect(isWithinPostingWindow(new Date("2026-12-01T00:00:00Z"))).toBe(true);
  });

  it("stays open until 23:59 SGT (15:59 UTC)", () => {
    expect(isWithinPostingWindow(new Date("2026-12-01T15:59:59Z"))).toBe(true);
  });

  it("closes at midnight SGT (16:00 UTC)", () => {
    expect(isWithinPostingWindow(new Date("2026-12-01T16:00:00Z"))).toBe(false);
  });

  it("is closed at 04:00 SGT, the old overnight slot (20:00 UTC)", () => {
    expect(isWithinPostingWindow(new Date("2026-12-01T20:00:00Z"))).toBe(false);
  });

  it("is still closed at 07:59 SGT (23:59 UTC)", () => {
    expect(isWithinPostingWindow(new Date("2026-12-01T23:59:59Z"))).toBe(false);
  });
});
