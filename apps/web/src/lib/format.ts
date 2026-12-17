import { CURRENCIES, Decimal, type CurrencyCode } from "@splitzy/shared";

/** Format a decimal string for display without going through a float. */
export function money(value: string, currency: CurrencyCode, opts: { sign?: boolean } = {}) {
  const d = new Decimal(value);
  const { symbol, decimals } = CURRENCIES[currency];
  const [int = "0", frac] = d.abs().toFixed(decimals).split(".");
  const body = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? `.${frac}` : "");
  const sign = d.isNegative() && !d.isZero() ? "−" : opts.sign && d.gt(0) ? "+" : "";
  return currency === "KHR" ? `${sign}${body} ${symbol}` : `${sign}${symbol}${body}`;
}

export const tone = (value: string) => {
  const d = new Decimal(value);
  return d.isZero() ? "text-muted-foreground" : d.isNegative() ? "text-negative" : "text-positive";
};

export function day(iso: string) {
  return new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
