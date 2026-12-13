// UR-05: amounts in SGD, dates in local time with the UTC string for hover.
// Packages-only imports (node --test loads this file directly).

export function sgd(cents: bigint | number): string {
  const c = typeof cents === "bigint" ? cents : BigInt(Math.round(cents));
  const sign = c < 0n ? "-" : "";
  const abs = c < 0n ? -c : c;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${sign}S$${whole}.${frac}`;
}

/** "an admin" / "a supplier" (LB-03); only vowel-initial words take "an". */
export function withArticle(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

export function shortAddr(address?: string | null): string {
  if (!address) return "";
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

type TimeLike = Date | string | number | bigint;

function toDate(value: TimeLike): Date {
  if (value instanceof Date) return value;
  if (typeof value === "string") return new Date(value);
  // Solidity uint64 timestamps are seconds; numbers/bigints arrive from chain reads.
  return new Date(Number(value) * 1000);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDate(value: TimeLike): string {
  const d = toDate(value);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtDateTime(value: TimeLike): string {
  const d = toDate(value);
  const hh = d.getHours().toString().padStart(2, "0");
  const mm = d.getMinutes().toString().padStart(2, "0");
  return `${fmtDate(d)}, ${hh}:${mm}`;
}

/** Put this in the title attribute so hovering reveals the UTC instant (UR-05). */
export function utcLabel(value: TimeLike): string {
  const d = toDate(value);
  const hh = d.getUTCHours().toString().padStart(2, "0");
  const mm = d.getUTCMinutes().toString().padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${hh}:${mm} UTC`;
}

/** "23h 14m" / "5m 02s" — cooldown and grace-period countdowns. */
export function duration(ms: number): string {
  if (ms <= 0) return "0m";
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const secs = Math.floor((ms % 60000) / 1000);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins.toString().padStart(2, "0")}m`;
  if (mins > 0) return `${mins}m ${secs.toString().padStart(2, "0")}s`;
  return `${secs}s`;
}
