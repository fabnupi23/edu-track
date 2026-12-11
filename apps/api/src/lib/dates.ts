/** Formats a DATE column (UTC midnight) as YYYY-MM-DD. */
export function toDateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Parses YYYY-MM-DD (already validated) into the UTC-midnight Date Prisma uses for DATE. */
export function fromDateString(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}
