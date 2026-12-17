import { Decimal as Base } from "decimal.js";
import { CURRENCIES, type CurrencyCode } from "./index";

// Enough significant digits that products of a 19-digit amount and a 20-digit rate are exact.
export const Decimal = Base.clone({ precision: 60 });
export type Decimal = InstanceType<typeof Decimal>;

export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_AMOUNT = new Decimal("999999999999");

export const decimalsOf = (c: CurrencyCode) => CURRENCIES[c].decimals;

export function parseAmount(value: string, currency: CurrencyCode, { allowZero = false } = {}): Decimal {
  const d = new Decimal(value);
  if (!d.isFinite() || d.isNegative() || (!allowZero && d.isZero())) {
    throw new DomainError("INVALID_AMOUNT", "Amount must be greater than 0");
  }
  if (d.gt(MAX_AMOUNT)) throw new DomainError("INVALID_AMOUNT", "Amount is too large");
  if (d.decimalPlaces() > decimalsOf(currency)) {
    throw new DomainError("INVALID_PRECISION", `${currency} allows at most ${decimalsOf(currency)} decimal places`);
  }
  return d;
}

/**
 * Divide `total` proportionally to `weights` without creating or losing a minor unit.
 * Largest-remainder method; ties go to the earlier weight.
 */
export function allocate(total: Decimal, weights: Decimal[], decimals: number): Decimal[] {
  if (weights.length === 0 || weights.some((w) => w.isNegative())) {
    throw new DomainError("INVALID_WEIGHTS", "Weights must be non-empty and non-negative");
  }
  const sum = weights.reduce((a, w) => a.plus(w), new Decimal(0));
  if (sum.isZero()) throw new DomainError("INVALID_WEIGHTS", "Weights must not all be zero");

  const scale = new Decimal(10).pow(decimals);
  const units = total.times(scale);
  if (!units.isInteger() || units.isNegative()) {
    throw new DomainError("INVALID_PRECISION", "Total has more precision than the currency allows");
  }

  // Scale weights to integers so floor and remainder are exact (no inexact division).
  const wScale = new Decimal(10).pow(Math.max(...weights.map((w) => w.decimalPlaces())));
  const ints = weights.map((w) => w.times(wScale));
  const intSum = sum.times(wScale);

  const parts = ints.map((w, index) => {
    const product = units.times(w);
    const floor = product.divToInt(intSum);
    return { index, floor, remainder: product.minus(floor.times(intSum)) };
  });
  let left = units.minus(parts.reduce((a, p) => a.plus(p.floor), new Decimal(0))).toNumber();
  const order = [...parts].sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (const p of order) {
    if (left-- <= 0) break;
    p.floor = p.floor.plus(1);
  }
  return parts.map((p) => p.floor.div(scale));
}
