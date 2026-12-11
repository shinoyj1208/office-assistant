// Natural-language date handling (Section 8.4), using chrono-node in the user's time zone.
import * as chrono from 'chrono-node';

/** Offset of `timeZone` from UTC in minutes at `at` (e.g. +330 for Asia/Kolkata). */
export function tzOffsetMinutes(timeZone: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(at);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
  } catch {
    return -at.getTimezoneOffset();
  }
}

export interface ParsedTime {
  date: Date;
  /** The exact span of the utterance chrono matched, e.g. "at 4 PM". */
  matched: string;
  index: number;
  hasTime: boolean;
}

/** Find the first date/time expression in `text`, preferring future dates. */
export function findTime(text: string, now: Date, timeZone: string, defaultHour = 9): ParsedTime | null {
  const results = chrono.parse(text, { instant: now, timezone: tzOffsetMinutes(timeZone, now) }, { forwardDate: true });
  if (!results.length) return null;
  const r = results[0];
  const hasTime = r.start.isCertain('hour');
  let date = r.start.date();
  if (!hasTime) {
    // "tomorrow" alone: use a sensible default hour in the user's zone.
    const offset = tzOffsetMinutes(timeZone, date);
    const local = new Date(date.getTime() + offset * 60000);
    local.setUTCHours(defaultHour, 0, 0, 0);
    date = new Date(local.getTime() - offset * 60000);
    if (date.getTime() <= now.getTime()) date = new Date(date.getTime() + 86400000);
  }
  return { date, matched: r.text, index: r.index, hasTime };
}

/** Remove the matched time phrase and any dangling preposition around it. */
export function stripTime(text: string, t: ParsedTime): string {
  const before = text.slice(0, t.index).replace(/\b(at|on|by|in|for|from|this|next)\s*$/i, '');
  const after = text.slice(t.index + t.matched.length);
  return `${before} ${after}`.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
}

/** Human echo of a time, e.g. "today 4:00 PM", "tomorrow 9:00 AM", "Mon, Dec 15 4:00 PM". */
export function formatWhen(date: Date, now: Date, timeZone: string): string {
  const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(date);
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 86400000));
  const k = dayKey(date);
  if (k === today) return `today ${time}`;
  if (k === tomorrow) return `tomorrow ${time}`;
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(date);
  return `${day} ${time}`;
}

export function formatDay(date: Date, now: Date, timeZone: string): string {
  return formatWhen(date, now, timeZone).replace(/\s\d{1,2}:\d{2}\s?[AP]M$/i, '');
}
