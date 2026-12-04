// Turns supported date phrases into "YYYY-MM-DD" using the server's clock.
import { addDays, toSqlDate } from "@/lib/dates";
import { normalizeDateTime } from "@/lib/validation";

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven"];

const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const ORDINAL = "(?:st|nd|rd|th)?";

/** Regex source matching one supported date phrase. */
export const DATE_PHRASE = [
  "day after tomorrow",
  "today",
  "tonight",
  "tomorrow",
  "next week",
  `in (?:\\d{1,3}|${NUMBERS.join("|")}) (?:days?|weeks?)`,
  `(?:(?:next|this) )?(?:${WEEKDAYS.join("|")})`,
  "\\d{4}-\\d{2}-\\d{2}",
  `\\d{1,2}${ORDINAL} (?:of )?${MONTH}(?: \\d{4})?`,
  `${MONTH} \\d{1,2}${ORDINAL}(?:,? \\d{4})?`,
].join("|");

/** "5pm", "5:30 pm" or "17:00". A bare number is too ambiguous to be a time. */
export const TIME_PHRASE = "(?:\\d{1,2}(?::\\d{2})? ?[ap]\\.?m\\.?|\\d{1,2}:\\d{2})";

function parseDay(phrase: string, now: Date): string | null {
  if (phrase === "today" || phrase === "tonight") return toSqlDate(now);
  if (phrase === "tomorrow") return toSqlDate(addDays(now, 1));
  if (phrase === "day after tomorrow") return toSqlDate(addDays(now, 2));
  if (phrase === "next week") return toSqlDate(addDays(now, 7));

  const relative = /^in (\w+) (day|week)s?$/.exec(phrase);
  if (relative) {
    const count = Number(relative[1]) || NUMBERS.indexOf(relative[1]) + 1;
    return toSqlDate(addDays(now, count * (relative[2] === "week" ? 7 : 1)));
  }

  const weekday = /^(?:(next|this) )?(\w+day)$/.exec(phrase);
  if (weekday) {
    const wanted = WEEKDAYS.indexOf(weekday[2]);
    if (wanted < 0) return null;
    let offset = (wanted - now.getDay() + 7) % 7;
    // "next Monday" is never today; "Monday" or "this Monday" may be.
    if (offset === 0 && weekday[1] === "next") offset = 7;
    return toSqlDate(addDays(now, offset));
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(phrase)) return normalizeDateTime(phrase) ? phrase : null;

  const day = /\d{1,2}(?!\d)/.exec(phrase)?.[0];
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}`).test(phrase));
  if (!day || month < 0) return null;
  const year = /\d{4}$/.exec(phrase)?.[0];
  const build = (y: number) => `${y}-${String(month + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
  let date = build(year ? Number(year) : now.getFullYear());
  // Without a year, a date that has passed means next year.
  if (!year && date < toSqlDate(now)) date = build(now.getFullYear() + 1);
  return normalizeDateTime(date) ? date : null;
}

function parseTime(phrase: string): string | null {
  const match = /^(\d{1,2})(?::(\d{2}))? ?(?:([ap])\.?m\.?)?$/.exec(phrase);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[3] === "p" ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Returns "YYYY-MM-DD" or "YYYY-MM-DD HH:mm", or null if either part is invalid. */
export function parseDate(day: string, time: string | undefined, now: Date): string | null {
  const date = parseDay(day.toLowerCase(), now);
  if (!date) return null;
  if (!time) return date;
  const clock = parseTime(time.toLowerCase());
  return clock ? `${date} ${clock}` : null;
}

/** Parses a whole value such as "next Monday at 5pm". */
export function parseDateValue(value: string, now: Date): string | null {
  const match = new RegExp(`^(?:on |by )?(${DATE_PHRASE})(?: at (${TIME_PHRASE}))?$`, "i").exec(value.trim());
  return match ? parseDate(match[1], match[2], now) : null;
}
