// Pure helpers behind the forms: parsing and formatting of what people type.

import { formatNumber } from "./format";

export type ParsedCell =
  { ok: true; points: number | null; excused: boolean } | { ok: false; error: string };

/** "" clears, "EX" excuses, otherwise a number with up to two decimals between 0 and the max. */
export function parseCell(text: string, max: number): ParsedCell {
  const value = text.trim();
  if (value === "") return { ok: true, points: null, excused: false };
  if (/^ex(cused)?$/i.test(value)) return { ok: true, points: null, excused: true };
  const normalised = value.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalised))
    return { ok: false, error: "Use a number with up to two decimals, or EX" };
  const points = Number(normalised);
  if (points > max) return { ok: false, error: `At most ${formatNumber(max)}` };
  return { ok: true, points, excused: false };
}

/** Sum of weights in basis points, so 33.33 + 33.33 + 33.34 is exactly 100. */
export function totalBasisPoints(weights: string[]): number {
  return weights.reduce((sum, w) => sum + Math.round((Number(w) || 0) * 100), 0);
}

/** ISO instant -> value for <input type="datetime-local"> in the browser's time zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The link the admin hands to the person; the token sits in the fragment, which is never sent to a server. */
export function activationLink(token: string, origin = window.location.origin): string {
  return `${origin}/activate#token=${encodeURIComponent(token)}`;
}
