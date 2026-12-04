// Helpers for the "YYYY-MM-DD HH:mm:ss" server-local strings used across the app.

const pad = (n: number) => String(n).padStart(2, "0");

export function toSqlDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function toSqlDateTime(date: Date): string {
  return `${toSqlDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

// Formatting treats the wall-clock value as UTC so server and browser render identical text.
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

function parse(value: string): Date {
  return new Date(`${value.replace(" ", "T")}Z`);
}

export function formatDate(value: string): string {
  return dateFormat.format(parse(value));
}

export function formatDateTime(value: string): string {
  const date = parse(value);
  return `${dateFormat.format(date)}, ${timeFormat.format(date)}`;
}

/** Due dates saved without a time end at 23:59, which is noise to display. */
export function formatDue(value: string | null): string {
  if (!value) return "No due date";
  return value.endsWith("23:59:00") ? formatDate(value) : formatDateTime(value);
}

export const formatDuration = (days: number) => `${days} day${days === 1 ? "" : "s"}`;
