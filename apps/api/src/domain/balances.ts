import { Decimal } from "./money";

export type LedgerEntry = { memberId: string; amount: Decimal };
export type MemberBalance = { paid: Decimal; share: Decimal; net: Decimal };

export function computeBalances(input: {
  memberIds: string[];
  paid: LedgerEntry[];
  share: LedgerEntry[];
  /** Confirmed settlements only. */
  settlements: { from: string; to: string; amount: Decimal }[];
}): Map<string, MemberBalance> {
  const zero = new Decimal(0);
  const out = new Map<string, MemberBalance>(
    input.memberIds.map((id) => [id, { paid: zero, share: zero, net: zero }]),
  );
  const get = (id: string) => {
    const b = out.get(id);
    if (!b) throw new Error(`Ledger references unknown member ${id}`);
    return b;
  };
  for (const e of input.paid) {
    const b = get(e.memberId);
    b.paid = b.paid.plus(e.amount);
    b.net = b.net.plus(e.amount);
  }
  for (const e of input.share) {
    const b = get(e.memberId);
    b.share = b.share.plus(e.amount);
    b.net = b.net.minus(e.amount);
  }
  for (const s of input.settlements) {
    const from = get(s.from);
    const to = get(s.to);
    from.net = from.net.plus(s.amount);
    to.net = to.net.minus(s.amount);
  }
  return out;
}
