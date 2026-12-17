import type { CurrencyCode, SplitInput } from "./index";
import { Decimal, DomainError, MAX_AMOUNT, allocate, decimalsOf, parseAmount } from "./money";

type Line = { memberId: string; amount: Decimal; baseAmount: Decimal };
export type ComputedExpense = {
  amount: Decimal;
  baseAmount: Decimal;
  payers: Line[];
  splits: (Line & { percentage: Decimal | null })[];
};

const sum = (xs: Decimal[]) => xs.reduce((a, x) => a.plus(x), new Decimal(0));
const byMember = <T extends { memberId: string }>(xs: T[]) =>
  [...xs].sort((a, b) => (a.memberId < b.memberId ? -1 : 1));

function assertUnique(ids: string[], what: string) {
  if (new Set(ids).size !== ids.length) throw new DomainError("DUPLICATE_MEMBER", `A member appears twice in ${what}`);
}

export function computeExpense(input: {
  amount: string;
  currency: CurrencyCode;
  baseCurrency: CurrencyCode;
  rate: Decimal;
  payers: { memberId: string; amount: string }[];
  split: SplitInput;
}): ComputedExpense {
  const { currency } = input;
  const decimals = decimalsOf(currency);
  const amount = parseAmount(input.amount, currency);

  assertUnique(input.payers.map((p) => p.memberId), "payers");
  const payers = byMember(input.payers).map((p) => ({ memberId: p.memberId, amount: parseAmount(p.amount, currency) }));
  if (!sum(payers.map((p) => p.amount)).eq(amount)) {
    throw new DomainError("PAYERS_MISMATCH", "Amounts paid must add up to the expense total");
  }

  let shares: { memberId: string; amount: Decimal; percentage: Decimal | null }[];
  const split = input.split;
  if (split.method === "EQUAL") {
    assertUnique(split.memberIds, "participants");
    const ids = [...split.memberIds].sort();
    const parts = allocate(amount, ids.map(() => new Decimal(1)), decimals);
    shares = ids.map((memberId, i) => ({ memberId, amount: parts[i]!, percentage: null }));
  } else if (split.method === "UNEQUAL") {
    assertUnique(split.shares.map((s) => s.memberId), "participants");
    shares = byMember(split.shares).map((s) => ({
      memberId: s.memberId,
      amount: parseAmount(s.amount, currency, { allowZero: true }),
      percentage: null,
    }));
    if (!sum(shares.map((s) => s.amount)).eq(amount)) {
      throw new DomainError("SPLIT_MISMATCH", "Split amounts must add up to the expense total");
    }
  } else {
    assertUnique(split.shares.map((s) => s.memberId), "participants");
    const sorted = byMember(split.shares);
    const percents = sorted.map((s) => new Decimal(s.percentage));
    if (!sum(percents).eq(100)) throw new DomainError("SPLIT_MISMATCH", "Percentages must add up to 100");
    const parts = allocate(amount, percents, decimals);
    shares = sorted.map((s, i) => ({ memberId: s.memberId, amount: parts[i]!, percentage: percents[i]! }));
  }

  const baseDecimals = decimalsOf(input.baseCurrency);
  const baseAmount = amount.times(input.rate).toDecimalPlaces(baseDecimals, Decimal.ROUND_HALF_UP);
  if (baseAmount.isZero()) throw new DomainError("INVALID_AMOUNT", "Amount is too small to convert to the group currency");
  if (baseAmount.gt(MAX_AMOUNT)) throw new DomainError("INVALID_AMOUNT", "Converted amount is too large");

  const payerBase = allocate(baseAmount, payers.map((p) => p.amount), baseDecimals);
  const splitBase = allocate(baseAmount, shares.map((s) => s.amount), baseDecimals);

  return {
    amount,
    baseAmount,
    payers: payers.map((p, i) => ({ ...p, baseAmount: payerBase[i]! })),
    splits: shares.map((s, i) => ({ ...s, baseAmount: splitBase[i]! })),
  };
}
