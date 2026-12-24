export const HOUR = 3_600_000;
export const EXIT_WINDOW_MIN = 15;

export type Rate = { rate_paise: number; day_cap_paise: number | null; grace_min: number };
export type Period = { starts_at: Date; ends_at: Date };

/** Total for a stay: per started hour, free inside the grace period, minus time covered by a pass. */
export function charge(rate: Rate, from: Date, to: Date, passes: Period[] = []): number {
  const start = from.getTime();
  const end = to.getTime();
  let billable = end - start;
  for (const p of passes)
    billable -= Math.max(0, Math.min(end, p.ends_at.getTime()) - Math.max(start, p.starts_at.getTime()));
  if (billable <= rate.grace_min * 60_000) return 0;
  const hours = Math.ceil(billable / HOUR);
  const cap = rate.day_cap_paise;
  if (!cap) return hours * rate.rate_paise;
  return Math.floor(hours / 24) * cap + Math.min((hours % 24) * rate.rate_paise, cap);
}

/** What must still be paid before the barrier opens. */
export function due(total: number, paid: number, exitBy: Date | null, now: Date): number {
  if (exitBy && now <= exitBy) return 0;
  return Math.max(0, total - paid);
}

export const rupees = (paise: number) =>
  "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
