// Calendar dates are days, not instants: format them in UTC so they never shift a day west of Greenwich.
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** "84.5 %"; "—" for no value. */
export function percent(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${formatNumber(value)} %`;
}

/** Up to two decimals, no trailing zeros: 4, 4.5, 4.25. */
export function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** One decimal on the reporting scale: 4.0, 3.5. */
export function scale(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : value.toFixed(1);
}

/** "40 / 50", "Excused", "—". */
export function points(value: number | null, max: number, excused = false): string {
  if (excused) return "Excused";
  return value === null ? "—" : `${formatNumber(value)} / ${formatNumber(max)}`;
}

/** Calendar dates from the API come as YYYY-MM-DD (UTC). */
export function calendarDate(value: string): string {
  return dateFormat.format(new Date(`${value}T00:00:00Z`));
}

export function dateTime(value: string | null): string {
  return value ? dateTimeFormat.format(new Date(value)) : "No due date";
}

/** "in 3 days", "today", "2 days ago". */
export function relativeDays(value: string, now = Date.now()): string {
  const days = Math.round((new Date(value).getTime() - now) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export const roleLabel = {
  ADMIN: "Administrator",
  TEACHER: "Teacher",
  STUDENT: "Student",
} as const;
