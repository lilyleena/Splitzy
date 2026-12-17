import { Decimal } from "./money";

export type Balance = { memberId: string; net: Decimal };
export type Transfer = { from: string; to: string; amount: Decimal };

export const EXACT_LIMIT = 15;

/** Largest debtor pays largest creditor until everyone is at zero. At most n-1 transfers. */
function settleGreedy(balances: Balance[]): Transfer[] {
  const work = balances.map((b) => ({ ...b }));
  const out: Transfer[] = [];
  for (;;) {
    let debtor: Balance | undefined;
    let creditor: Balance | undefined;
    for (const b of work) {
      if (b.net.lt(0) && (!debtor || b.net.lt(debtor.net))) debtor = b;
      if (b.net.gt(0) && (!creditor || b.net.gt(creditor.net))) creditor = b;
    }
    if (!debtor || !creditor) return out;
    const amount = Decimal.min(debtor.net.neg(), creditor.net);
    out.push({ from: debtor.memberId, to: creditor.memberId, amount });
    debtor.net = debtor.net.plus(amount);
    creditor.net = creditor.net.minus(amount);
  }
}

/** Partition into the maximum number of disjoint zero-sum subsets. */
function partitionZeroSum(balances: Balance[]): Balance[][] {
  const n = balances.length;
  // Balances have at most 4 decimals and can exceed 2^53 once scaled, so sum as BigInt.
  const values = balances.map((b) => BigInt(b.net.times(10_000).toFixed(0)));
  const size = 1 << n;
  const sums: bigint[] = new Array(size).fill(0n);
  // best[mask] = max number of zero-sum prefixes over all orderings of mask's members.
  const best = new Int8Array(size);
  const removed = new Int8Array(size);
  for (let mask = 1; mask < size; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    sums[mask] = sums[mask ^ (1 << low)]! + values[low]!;
    let top = -1;
    let pick = 0;
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const prev = best[mask ^ (1 << i)]!;
      if (prev > top) {
        top = prev;
        pick = i;
      }
    }
    best[mask] = top + (sums[mask] === 0n ? 1 : 0);
    removed[mask] = pick;
  }

  const groups: Balance[][] = [];
  let current: Balance[] = [];
  let mask = size - 1;
  while (mask) {
    const i = removed[mask]!;
    current.push(balances[i]!);
    mask ^= 1 << i;
    if (sums[mask] === 0n) {
      groups.push(current);
      current = [];
    }
  }
  return groups;
}

export function simplifyDebts(input: Balance[]): Transfer[] {
  const total = input.reduce((a, b) => a.plus(b.net), new Decimal(0));
  if (!total.isZero()) throw new Error(`Balances must sum to zero, got ${total.toString()}`);

  const nonZero = input
    .filter((b) => !b.net.isZero())
    .sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
  if (nonZero.length === 0) return [];
  if (nonZero.length > EXACT_LIMIT) return settleGreedy(nonZero);
  return partitionZeroSum(nonZero).flatMap(settleGreedy);
}
