import type { z } from "zod";
import type * as S from "@splitzy/shared";
import type { ActivityItemDto, AnalyticsDto, CurrencyCode, GroupBalancesDto, MyBalancesDto, TransferDto } from "@splitzy/shared";
import { prisma } from "../db";
import { AppError } from "../errors";
import { Decimal } from "../domain/money";
import { simplifyDebts } from "../domain/simplify";
import { groupBalances, listMembers, nameOf, requireMember } from "./access";
import { expenseInclude, toExpenseDto } from "./expenses";
import { settlementInclude, toSettlementDto } from "./settlements";

export async function getGroupBalances(groupId: string, userId: string): Promise<GroupBalancesDto> {
  const me = await requireMember(prisma, groupId, userId);
  // One snapshot, so members, expenses and settlements are read at the same point in time.
  const [members, balances] = await prisma.$transaction(
    async (tx) => [await listMembers(tx, groupId), await groupBalances(tx, groupId)] as const,
    { isolationLevel: "RepeatableRead" },
  );
  const plan = simplifyDebts([...balances].map(([memberId, b]) => ({ memberId, net: b.net })));
  const zero = new Decimal(0);
  return {
    currency: me.group.baseCurrency as CurrencyCode,
    members: members.map((m) => {
      const b = balances.get(m.id)!;
      const total = (side: "from" | "to") =>
        plan.filter((t) => t[side] === m.id).reduce((a, t) => a.plus(t.amount), zero).toFixed();
      return {
        memberId: m.id, name: m.name, photoUrl: m.photoUrl, active: m.active,
        paid: b.paid.toFixed(), share: b.share.toFixed(), net: b.net.toFixed(),
        owes: total("from"), owed: total("to"),
      };
    }),
    plan: plan.map((t): TransferDto => ({ fromMemberId: t.from, toMemberId: t.to, amount: t.amount.toFixed() })),
  };
}

export async function getMyBalances(userId: string): Promise<MyBalancesDto> {
  const memberships = await prisma.groupMember.findMany({
    where: { userId, leftAt: null },
    include: { group: true },
  });
  const totals = new Map<CurrencyCode, { net: Decimal; owe: Decimal; owed: Decimal }>();
  const suggestions: MyBalancesDto["suggestions"] = [];
  for (const m of memberships) {
    const b = await getGroupBalances(m.groupId, userId);
    const mine = b.members.find((x) => x.memberId === m.id)!;
    const t = totals.get(b.currency) ?? { net: new Decimal(0), owe: new Decimal(0), owed: new Decimal(0) };
    totals.set(b.currency, { net: t.net.plus(mine.net), owe: t.owe.plus(mine.owes), owed: t.owed.plus(mine.owed) });
    if (m.group.archivedAt) continue;
    const person = (id: string) => ({ memberId: id, name: b.members.find((x) => x.memberId === id)!.name });
    for (const p of b.plan) {
      if (p.fromMemberId !== m.id && p.toMemberId !== m.id) continue;
      suggestions.push({ groupId: m.groupId, groupName: m.group.name, currency: b.currency, amount: p.amount, from: person(p.fromMemberId), to: person(p.toMemberId) });
    }
  }
  const pending = await prisma.settlement.findMany({
    where: {
      status: { in: ["PENDING", "AWAITING_CONFIRMATION"] },
      group: { members: { some: { userId, leftAt: null } } },
      OR: [{ from: { userId } }, { to: { userId } }],
    },
    include: settlementInclude,
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return {
    totals: [...totals].map(([currency, t]) => ({ currency, net: t.net.toFixed(), owe: t.owe.toFixed(), owed: t.owed.toFixed() })),
    suggestions,
    pending: pending.map((s) => toSettlementDto(s, userId)),
  };
}

function decodeCursor(cursor: string) {
  const [iso, id] = cursor.split("|");
  const at = new Date(iso ?? "");
  if (!id || !/^[0-9a-f-]{36}$/.test(id) || Number.isNaN(at.getTime())) throw new AppError(400, "VALIDATION_ERROR", "Invalid cursor");
  return { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: id } }] };
}

export async function getActivity(userId: string, q: z.infer<typeof S.activityQuery>) {
  const memberships = await prisma.groupMember.findMany({
    where: { userId, leftAt: null, groupId: q.groupId },
    select: { groupId: true, role: true },
  });
  const roles = new Map(memberships.map((m) => [m.groupId, m.role]));
  const groupId = { in: [...roles.keys()] };
  const after = q.cursor ? [decodeCursor(q.cursor)] : [];
  const from = q.from ? new Date(q.from) : undefined;
  const to = q.to ? new Date(q.to) : undefined;
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
  const take = q.limit + 1;

  const wantExpenses = q.type !== "settlement";
  // Repayments have no category, so a category filter implies expenses only.
  const wantSettlements = q.type !== "expense" && !q.category;
  const [expenses, settlements] = await Promise.all([
    wantExpenses
      ? prisma.expense.findMany({
          where: { groupId, deletedAt: null, category: q.category, expenseDate: { gte: from, lte: to }, AND: after },
          include: expenseInclude, orderBy, take,
        })
      : [],
    wantSettlements
      ? prisma.settlement.findMany({
          where: { groupId, createdAt: { gte: from, lt: to ? new Date(to.getTime() + 86_400_000) : undefined }, AND: after },
          include: settlementInclude, orderBy, take,
        })
      : [],
  ]);
  const merged = [
    ...expenses.map((e) => ({ at: e.createdAt, id: e.id, item: { type: "expense", date: e.createdAt.toISOString(), expense: toExpenseDto(e, userId, roles.get(e.groupId)!) } as ActivityItemDto })),
    ...settlements.map((s) => ({ at: s.createdAt, id: s.id, item: { type: "settlement", date: s.createdAt.toISOString(), settlement: toSettlementDto(s, userId) } as ActivityItemDto })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1));
  const page = merged.slice(0, q.limit);
  const last = page.at(-1);
  return {
    data: page.map((x) => x.item),
    nextCursor: merged.length > q.limit && last ? `${last.at.toISOString()}|${last.id}` : null,
  };
}

export async function getGroupAnalytics(groupId: string, userId: string): Promise<AnalyticsDto> {
  const me = await requireMember(prisma, groupId, userId);
  const where = { groupId, deletedAt: null };
  const [byCategory, expenses, members, balances] = await Promise.all([
    prisma.expense.groupBy({ by: ["category"], where, _sum: { baseAmount: true } }),
    prisma.expense.findMany({ where, select: { expenseDate: true, baseAmount: true } }),
    listMembers(prisma, groupId),
    groupBalances(prisma, groupId),
  ]);
  const months = new Map<string, Decimal>();
  let total = new Decimal(0);
  for (const e of expenses) {
    const key = e.expenseDate.toISOString().slice(0, 7);
    const amount = new Decimal(e.baseAmount.toString());
    months.set(key, (months.get(key) ?? new Decimal(0)).plus(amount));
    total = total.plus(amount);
  }
  return {
    currency: me.group.baseCurrency as CurrencyCode,
    total: total.toFixed(),
    expenseCount: expenses.length,
    byCategory: byCategory
      .map((c) => ({ category: c.category, amount: c._sum.baseAmount!.toFixed() }))
      .sort((a, b) => new Decimal(b.amount).comparedTo(a.amount)),
    byMember: members
      .map((m) => ({ memberId: m.id, name: m.name, paid: balances.get(m.id)!.paid.toFixed(), share: balances.get(m.id)!.share.toFixed() }))
      .filter((m) => m.paid !== "0" || m.share !== "0"),
    byMonth: [...months].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, amount]) => ({ month, amount: amount.toFixed() })),
  };
}
