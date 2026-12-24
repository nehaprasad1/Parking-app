const IST = "Asia/Kolkata";
export const clock = (d: Date) => new Date(d).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });
export const day = (d: Date) => new Date(d).toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
export const span = (from: Date, to: Date) => {
  const m = Math.max(0, Math.floor((+to - +from) / 60_000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
