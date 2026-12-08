// Message timestamps, kept free of browser APIs so it can be unit tested in Node.

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const WEEKDAYS = ['Su.', 'Mo.', 'Tu.', 'We.', 'Th.', 'Fr.', 'Sa.'];

/** Aside stamps messages in epoch milliseconds; anything smaller is read as seconds. */
export function toMillis(ts: unknown): number | undefined {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return undefined;
  const ms = ts < 1e12 ? ts * 1000 : ts;
  return Number.isNaN(new Date(ms).getTime()) ? undefined : ms;
}

/** The short date on its own, the way Jordan reads it: "Tu. 12/8/2026". */
export function formatShortDate(ts: unknown): string {
  const ms = toMillis(ts);
  if (ms === undefined) return '';
  const date = new Date(ms);
  return `${WEEKDAYS[date.getDay()]} ${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

/** Label for a message: the short date, then the clock time, e.g. "Tu. 12/8/2026 2:41 PM". */
export function formatMessageTime(ts: unknown): string {
  const ms = toMillis(ts);
  if (ms === undefined) return '';
  return `${formatShortDate(ms)} ${clock.format(new Date(ms))}`;
}

/** The whole date and time, for the tooltip and the screen reader. */
export function formatFullTime(ts: unknown): string {
  const ms = toMillis(ts);
  return ms === undefined ? '' : full.format(new Date(ms));
}
