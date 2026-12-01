import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { adminDbMock, sendTextMock, sendPhotoMock, sendVideoMock } = vi.hoisted(() => ({
  adminDbMock: vi.fn(),
  sendTextMock: vi.fn(),
  sendPhotoMock: vi.fn(),
  sendVideoMock: vi.fn(),
}));
vi.mock("@/lib/channel/db", () => ({ adminDb: adminDbMock }));
vi.mock("@/lib/channel/sender", () => ({
  sendChannelText: sendTextMock,
  sendChannelPhoto: sendPhotoMock,
  sendChannelVideo: sendVideoMock,
}));

import { POST } from "./route";

function req(auth = "Bearer testsecret") {
  return new Request("https://app.test/api/channel/dispatch", {
    method: "POST",
    headers: { Authorization: auth },
  });
}

// Minimal chainable Supabase stub. `queued` = the rows returned by the select;
// `claim` = what the queued→posting update returns (non-empty = we won the row).
function stubDb({ queued, claim }: { queued: unknown[]; claim: unknown[] }) {
  const updates: Record<string, unknown>[] = [];
  const api = {
    from() { return api; },
    select() { return api; },
    eq() { return api; },
    lte() { return api; },
    order() { return api; },
    limit() { return Promise.resolve({ data: queued }); },
    update(payload: Record<string, unknown>) {
      updates.push(payload);
      const isClaim = payload.status === "posting";
      return {
        eq() { return this; },
        select() { return Promise.resolve({ data: isClaim ? claim : [] }); },
        then(res: (v: { data: unknown[] }) => void) { return Promise.resolve({ data: [] }).then(res); },
      };
    },
    _updates: updates,
  };
  return api;
}

// 12:00 SGT — inside the 08:00–24:00 posting window.
const MIDDAY_SGT = new Date("2026-12-01T04:00:00Z");
// 02:00 SGT — overnight, outside the window.
const OVERNIGHT_SGT = new Date("2026-12-01T18:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MIDDAY_SGT);
  adminDbMock.mockReset(); sendTextMock.mockReset(); sendPhotoMock.mockReset(); sendVideoMock.mockReset();
  process.env.CHANNEL_CRON_SECRET = "testsecret";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supa.test";
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/channel/dispatch", () => {
  it("rejects a bad secret with 401", async () => {
    const res = await POST(req("Bearer wrong") as never);
    expect(res.status).toBe(401);
  });

  it("posts a text row and marks it posted", async () => {
    const row = { id: "r1", kind: "library", status: "queued", body: "**hi**",
      image_url: null, link_url: null, attempts: 0 };
    const db = stubDb({ queued: [row], claim: [{ id: "r1" }] });
    adminDbMock.mockReturnValue(db);
    sendTextMock.mockResolvedValue({ ok: true, messageId: 9 });

    const res = await POST(req() as never);
    expect(res.status).toBe(200);
    expect(sendTextMock).toHaveBeenCalledOnce();
    expect(sendTextMock.mock.calls[0][0]).toContain("<b>hi</b>");
    expect(db._updates.some((u) => u.status === "posted" && u.telegram_message_id === 9)).toBe(true);
  });

  it("uses sendPhoto when image_url is present and appends the link", async () => {
    const row = { id: "r2", kind: "analysis_daily", status: "queued", body: "read",
      image_url: "https://img/c.png", link_url: "https://app.x/daily", attempts: 0 };
    const db = stubDb({ queued: [row], claim: [{ id: "r2" }] });
    adminDbMock.mockReturnValue(db);
    sendPhotoMock.mockResolvedValue({ ok: true, messageId: 3 });

    await POST(req() as never);
    expect(sendPhotoMock).toHaveBeenCalledOnce();
    expect(sendPhotoMock.mock.calls[0][1]).toContain("Full breakdown in the app");
  });

  it("long caption: posts photo then text reply, marks posted with the photo id", async () => {
    const longBody = "x".repeat(1200);
    const row = { id: "r4", kind: "analysis_macro", status: "queued", body: longBody,
      image_url: "https://img/m.png", link_url: null, attempts: 0 };
    const db = stubDb({ queued: [row], claim: [{ id: "r4" }] });
    adminDbMock.mockReturnValue(db);
    sendPhotoMock.mockResolvedValue({ ok: true, messageId: 5 });
    sendTextMock.mockResolvedValue({ ok: true, messageId: 6 });

    await POST(req() as never);
    expect(sendPhotoMock).toHaveBeenCalledOnce();
    expect(sendTextMock.mock.calls[0][1]).toMatchObject({ replyTo: 5 });
    // tracked message id is the photo (the visible post), and it is not re-queued
    expect(db._updates.some((u) => u.status === "posted" && u.telegram_message_id === 5)).toBe(true);
  });

  it("long caption: re-queues (no duplicate) when the photo itself fails", async () => {
    const row = { id: "r5", kind: "analysis_macro", status: "queued", body: "y".repeat(1200),
      image_url: "https://img/m.png", link_url: null, attempts: 0 };
    const db = stubDb({ queued: [row], claim: [{ id: "r5" }] });
    adminDbMock.mockReturnValue(db);
    sendPhotoMock.mockResolvedValue({ ok: false, detail: "photo boom" });

    await POST(req() as never);
    expect(sendTextMock).not.toHaveBeenCalled();
    expect(db._updates.some((u) => u.status === "queued" && u.attempts === 1)).toBe(true);
  });

  it("re-queues a row on send failure and records the error", async () => {
    const row = { id: "r3", kind: "library", status: "queued", body: "x",
      image_url: null, link_url: null, attempts: 0 };
    const db = stubDb({ queued: [row], claim: [{ id: "r3" }] });
    adminDbMock.mockReturnValue(db);
    sendTextMock.mockResolvedValue({ ok: false, detail: "boom" });

    await POST(req() as never);
    expect(db._updates.some((u) => u.status === "queued" && u.attempts === 1)).toBe(true);
  });

  it("holds every queued post overnight: nothing is claimed or sent outside 08:00–24:00 SGT", async () => {
    vi.setSystemTime(OVERNIGHT_SGT);
    const row = { id: "r6", kind: "library", status: "queued", body: "x",
      image_url: null, video_url: null, link_url: null, attempts: 0 };
    const db = stubDb({ queued: [row], claim: [{ id: "r6" }] });
    adminDbMock.mockReturnValue(db);

    const res = await POST(req() as never);
    expect(await res.json()).toMatchObject({ ok: true, processed: 0, held: "outside_posting_window" });
    expect(sendTextMock).not.toHaveBeenCalled();
    expect(db._updates).toHaveLength(0);
  });

  it("uses sendVideo when video_url is present, with the caption and buttons", async () => {
    const row = { id: "r7", kind: "library", status: "queued", body: "**watch**",
      image_url: null, video_url: "https://vid/course-4x5.mp4", link_url: null, attempts: 0,
      button_set: [{ text: "Start", slug: "course" }] };
    const db = stubDb({ queued: [row], claim: [{ id: "r7" }] });
    adminDbMock.mockReturnValue(db);
    sendVideoMock.mockResolvedValue({ ok: true, messageId: 21 });

    await POST(req() as never);
    expect(sendPhotoMock).not.toHaveBeenCalled();
    expect(sendVideoMock).toHaveBeenCalledOnce();
    const [url, caption, opts] = sendVideoMock.mock.calls[0];
    expect(url).toBe("https://vid/course-4x5.mp4");
    expect(caption).toContain("<b>watch</b>");
    expect((opts as { buttons: { url: string }[][] }).buttons[0][0].url).toContain("/go/course?p=r7");
    expect(db._updates.some((u) => u.status === "posted" && u.telegram_message_id === 21)).toBe(true);
  });

  it("long caption with a video: posts the video, then the text as a reply", async () => {
    const row = { id: "r8", kind: "library", status: "queued", body: "z".repeat(1200),
      image_url: null, video_url: "https://vid/news-4x5.mp4", link_url: null, attempts: 0 };
    const db = stubDb({ queued: [row], claim: [{ id: "r8" }] });
    adminDbMock.mockReturnValue(db);
    sendVideoMock.mockResolvedValue({ ok: true, messageId: 31 });
    sendTextMock.mockResolvedValue({ ok: true, messageId: 32 });

    await POST(req() as never);
    expect(sendVideoMock.mock.calls[0][1]).toBe("");
    expect(sendTextMock.mock.calls[0][1]).toMatchObject({ replyTo: 31 });
    expect(db._updates.some((u) => u.status === "posted" && u.telegram_message_id === 31)).toBe(true);
  });
});
