import { env } from "../config/env.js";

// Opening hours, in local time (LOCAL_UTC_OFFSET). Each opening is a weekday
// (0 Monday … 6 Sunday) with "HH:MM" opens and closes; one that closes before
// it opens runs past midnight into the next day. A day with no opening is closed.

const DAY = 1440;
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const toMinutes = (time) => {
  const [h, m] = String(time).split(":").map(Number);
  return h * 60 + m;
};

/** Minutes since Monday 00:00 local time, for a moment. */
function weekMinute(date) {
  const local = new Date(date.getTime() + env.localOffsetMinutes * 60_000);
  const weekday = (local.getUTCDay() + 6) % 7;
  return weekday * DAY + local.getUTCHours() * 60 + local.getUTCMinutes();
}

/** Each opening as [start, end) minutes of the week; one running past Sunday night wraps. */
function spans(hours) {
  return hours.map((h) => {
    const start = h.weekday * DAY + toMinutes(h.opens);
    const length = (toMinutes(h.closes) - toMinutes(h.opens) + DAY) % DAY || DAY;
    return [start, start + length];
  });
}

const within = (minute, [start, end]) => (minute >= start && minute < end) || (end > 7 * DAY && minute + 7 * DAY < end);

/** Whether the hours have the place open at this moment. */
export function isOpenAt(hours, date = new Date()) {
  const minute = weekMinute(date);
  return spans(hours).some((span) => within(minute, span));
}

/** The next moment the place opens, within a week (now if it is open), or null when it never does. */
export function nextOpening(hours, from = new Date()) {
  if (!hours.length) return null;
  if (isOpenAt(hours, from)) return from;
  const now = weekMinute(from);
  let best = null;
  for (const [start] of spans(hours)) {
    const ahead = (start - now + 7 * DAY) % (7 * DAY);
    if (best === null || ahead < best) best = ahead;
  }
  // whole minutes: drop the seconds of `from`
  const base = Math.floor(from.getTime() / 60_000) * 60_000;
  return new Date(base + best * 60_000);
}

/** When the current opening ends, or null when closed. */
export function closesAt(hours, date = new Date()) {
  const minute = weekMinute(date);
  for (const span of spans(hours)) {
    if (within(minute, span)) {
      const left = (span[1] - minute + 7 * DAY) % (7 * DAY) || 7 * DAY;
      return new Date(Math.floor(date.getTime() / 60_000) * 60_000 + left * 60_000);
    }
  }
  return null;
}

/** Validates hours from a form: [{ weekday, opens: "HH:MM", closes: "HH:MM" }], at most 3 a day. */
export function parseHours(value) {
  if (!Array.isArray(value) || value.length > 21) throw new Error("Opening hours must be a list");
  const perDay = new Map();
  return value.map((h, i) => {
    const weekday = Number(h?.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new Error(`Opening ${i + 1}: choose a day`);
    for (const key of ["opens", "closes"]) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(h?.[key] ?? ""))) throw new Error(`Opening ${i + 1}: ${key} must be a time like 08:30`);
    if (h.opens === h.closes) throw new Error(`Opening ${i + 1}: it cannot open and close at the same time`);
    perDay.set(weekday, (perDay.get(weekday) ?? 0) + 1);
    if (perDay.get(weekday) > 3) throw new Error(`${WEEKDAYS[weekday]}: at most 3 openings a day`);
    return { weekday, opens: h.opens, closes: h.closes };
  });
}

/** "14:30" today, "tomorrow at 08:00", or "Saturday at 18:00", in local time: for messages. */
export function whenInWords(date, now = new Date()) {
  const shift = (d) => new Date(d.getTime() + env.localOffsetMinutes * 60_000);
  const local = shift(date);
  const today = shift(now);
  const time = `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
  const days = Math.round((Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) / 86400_000);
  if (days === 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `${WEEKDAYS[(local.getUTCDay() + 6) % 7]} at ${time}`;
}
