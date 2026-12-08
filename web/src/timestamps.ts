// Message timestamps, kept free of browser APIs so it can be unit tested in Node.

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const monthDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const DAY_MS = 24 * 60 * 60 * 1000;

/** Aside stamps messages in epoch milliseconds; anything smaller is read as seconds. */
export function toMillis(ts: unknown): number | undefined {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return undefined;
  const ms = ts < 1e12 ? ts * 1000 : ts;
  return Number.isNaN(new Date(ms).getTime()) ? undefined : ms;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Short label for a message: the time today, "Yesterday 2:41 PM", or "Dec 7, 2:41 PM". */
export function formatMessageTime(ts: unknown, now: Date = new Date()): string {
  const ms = toMillis(ts);
  if (ms === undefined) return '';
  const date = new Date(ms);
  const time = clock.format(date);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
  if (days === 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  const day = monthDay.format(date);
  return date.getFullYear() === now.getFullYear() ? `${day}, ${time}` : `${day}, ${date.getFullYear()}, ${time}`;
}

/** The whole date and time, for the tooltip and the screen reader. */
export function formatFullTime(ts: unknown): string {
  const ms = toMillis(ts);
  return ms === undefined ? '' : full.format(new Date(ms));
}
