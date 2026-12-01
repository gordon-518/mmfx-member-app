// The channel posts only between 08:00 and midnight Singapore time (Gordon,
// 1 Dec 2026: "nothing overnight"). The pg_cron schedules are written in UTC
// and SGT is UTC+8 with no daylight saving, so the rotation slots
// `0 0,4,8,12 * * *` land at 08:00, 12:00, 16:00 and 20:00 SGT. This check is
// the backstop for anything else that queues a post, such as a daily analysis
// published late at night: the dispatcher holds it until 08:00.

const SGT_OFFSET_HOURS = 8;
const WINDOW_OPENS_SGT_HOUR = 8;

export function isWithinPostingWindow(now: Date): boolean {
  const sgtHour = (now.getUTCHours() + SGT_OFFSET_HOURS) % 24;
  return sgtHour >= WINDOW_OPENS_SGT_HOUR;
}
