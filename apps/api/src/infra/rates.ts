import type { CurrencyCode } from "@splitzy/shared";
import { prisma } from "../db";
import { AppError } from "../errors";
import { Decimal } from "../domain/money";

export interface RateProvider {
  readonly name: string;
  /** Units of `to` per 1 unit of `from`, as of now. */
  fetchRate(from: CurrencyCode, to: CurrencyCode): Promise<Decimal>;
}

export const openErApi: RateProvider = {
  name: "open-er-api",
  async fetchRate(from, to) {
    const res = await fetch(`https://open.er-api.com/v6/latest/${from}`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`Rate provider returned ${res.status}`);
    const body = (await res.json()) as { rates?: Record<string, number> };
    const value = body.rates?.[to];
    if (!value || !(value > 0)) throw new Error(`Rate provider has no ${from}/${to} rate`);
    return new Decimal(String(value)).toDecimalPlaces(10);
  },
};

let provider: RateProvider | null = null;
export function setRateProvider(p: RateProvider | null) {
  provider = p;
}

/** Today's rate, cached per day in ExchangeRate. */
export async function getRate(from: CurrencyCode, to: CurrencyCode): Promise<Decimal> {
  if (from === to) return new Decimal(1);
  const unavailable = new AppError(422, "RATE_UNAVAILABLE", `No ${from} to ${to} rate is available. Enter the rate manually.`);
  if (!provider) throw unavailable;

  const rateDate = new Date(new Date().toISOString().slice(0, 10));
  const key = { fromCode: from, toCode: to, rateDate, source: provider.name };
  const cached = await prisma.exchangeRate.findUnique({ where: { fromCode_toCode_rateDate_source: key } });
  if (cached) return new Decimal(cached.rate.toString());

  let rate: Decimal;
  try {
    rate = await provider.fetchRate(from, to);
  } catch {
    throw unavailable;
  }
  if (rate.lte(0)) throw unavailable;
  await prisma.exchangeRate.createMany({ data: [{ ...key, rate: rate.toFixed(10) }], skipDuplicates: true });
  return rate;
}
