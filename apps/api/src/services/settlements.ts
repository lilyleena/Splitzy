import type { ActivityAction, Prisma, SettlementStatus } from "@prisma/client";
import type { z } from "zod";
import type * as S from "@splitzy/shared";
import type { CurrencyCode, SettlementDto } from "@splitzy/shared";
import { prisma, type Tx } from "../db";
import { conflict, forbidden, notFound, rule } from "../errors";
import { Decimal, parseAmount } from "../domain/money";
import { enqueue } from "../infra/notifications";
import { groupChanged } from "../infra/realtime";
import { assertWritable, groupBalances, logActivity, nameOf, requireMember, withGroupLock } from "./access";

export const settlementInclude = {
  group: true,
  from: { include: { user: true } },
  to: { include: { user: true } },
} satisfies Prisma.SettlementInclude;
type Row = Prisma.SettlementGetPayload<{ include: typeof settlementInclude }>;

type Action = SettlementDto["actions"][number];

function allowedActions(s: Row, userId: string): Action[] {
  if (s.group.archivedAt) return [];
  const open = s.status === "PENDING" || s.status === "AWAITING_CONFIRMATION";
  if (!open) return [];
  const out: Action[] = [];
  if (s.status === "PENDING" && s.from.userId === userId) out.push("mark-paid");
  if (s.to.userId === userId) out.push("confirm");
  if (s.to.userId === userId && s.status === "AWAITING_CONFIRMATION") out.push("reject");
  if (s.createdById === userId) out.push("cancel");
  return out;
}

export const toSettlementDto = (s: Row, userId: string): SettlementDto => ({
  id: s.id,
  groupId: s.groupId,
  groupName: s.group.name,
  from: { memberId: s.fromMemberId, name: nameOf(s.from.user) },
  to: { memberId: s.toMemberId, name: nameOf(s.to.user) },
  amount: s.amount.toFixed(),
  currency: s.currency as CurrencyCode,
  status: s.status,
  note: s.note,
  createdAt: s.createdAt.toISOString(),
  actions: allowedActions(s, userId),
});

async function assertWithinBalances(tx: Tx, groupId: string, from: string, to: string, amount: Decimal) {
  const balances = await groupBalances(tx, groupId);
  if (amount.gt(balances.get(from)!.net.neg())) throw rule("EXCEEDS_DEBT", "This is more than the payer currently owes in this group");
  if (amount.gt(balances.get(to)!.net)) throw rule("EXCEEDS_CREDIT", "This is more than the recipient is currently owed in this group");
}

export async function listSettlements(groupId: string, userId: string, q: z.infer<typeof S.listSettlementsQuery>) {
  await requireMember(prisma, groupId, userId);
  const rows = await prisma.settlement.findMany({
    where: { groupId, status: q.status },
    include: settlementInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, q.limit);
  return { data: page.map((s) => toSettlementDto(s, userId)), nextCursor: rows.length > q.limit ? page.at(-1)!.id : null };
}

export async function createSettlement(groupId: string, userId: string, body: z.infer<typeof S.createSettlementBody>) {
  const row = await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    assertWritable(me.group);
    if (body.fromMemberId === body.toMemberId) throw rule("SAME_MEMBER", "Payer and recipient must be different people");
    if (me.id !== body.fromMemberId && me.id !== body.toMemberId) throw forbidden("You can only record repayments you pay or receive");
    if (body.markPaid && me.id !== body.fromMemberId) throw forbidden("Only the payer can mark a repayment as paid");
    const count = await tx.groupMember.count({ where: { groupId, leftAt: null, id: { in: [body.fromMemberId, body.toMemberId] } } });
    if (count !== 2) throw rule("INVALID_MEMBER", "Both people must be current members of this group");
    const currency = me.group.baseCurrency as CurrencyCode;
    const amount = parseAmount(body.amount, currency);
    await assertWithinBalances(tx, groupId, body.fromMemberId, body.toMemberId, amount);

    const created = await tx.settlement.create({
      data: {
        groupId, createdById: userId, currency,
        fromMemberId: body.fromMemberId, toMemberId: body.toMemberId,
        amount: amount.toFixed(), note: body.note,
        status: body.markPaid ? "AWAITING_CONFIRMATION" : "PENDING",
      },
      include: settlementInclude,
    });
    await logActivity(tx, { groupId, actorId: userId, action: "SETTLEMENT_CREATED", entityId: created.id, after: { amount: amount.toFixed(), status: created.status } });
    const other = created.from.userId === userId ? created.to.userId : created.from.userId;
    await enqueue(tx, "SETTLEMENT_REQUESTED", [other],
      body.markPaid
        ? `${nameOf(created.from.user)} says they paid you ${amount.toFixed()} ${currency} in “${me.group.name}”. Please confirm.`
        : `New repayment of ${amount.toFixed()} ${currency} recorded between you and ${nameOf(me.id === created.fromMemberId ? created.from.user : created.to.user)} in “${me.group.name}”.`);
    return created;
  });
  groupChanged(groupId);
  return toSettlementDto(row, userId);
}

const transitions: Record<Action, { to: SettlementStatus; log: ActivityAction }> = {
  "mark-paid": { to: "AWAITING_CONFIRMATION", log: "SETTLEMENT_MARKED_PAID" },
  confirm: { to: "CONFIRMED", log: "SETTLEMENT_CONFIRMED" },
  reject: { to: "REJECTED", log: "SETTLEMENT_REJECTED" },
  cancel: { to: "CANCELLED", log: "SETTLEMENT_CANCELLED" },
};

export async function transitionSettlement(id: string, userId: string, action: Action) {
  const found = await prisma.settlement.findFirst({
    where: { id, group: { members: { some: { userId, leftAt: null } } } },
    select: { groupId: true },
  });
  if (!found) throw notFound("Repayment");
  const { groupId } = found;

  const row = await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    assertWritable(me.group);
    const s = await tx.settlement.findUniqueOrThrow({ where: { id }, include: settlementInclude });
    if (!allowedActions(s, userId).includes(action)) {
      const actor = { "mark-paid": s.from.userId, confirm: s.to.userId, reject: s.to.userId, cancel: s.createdById }[action];
      if (actor !== userId) throw forbidden();
      throw conflict("INVALID_TRANSITION", `This repayment is ${s.status.toLowerCase().replace("_", " ")}`);
    }
    if (action === "confirm") {
      await assertWithinBalances(tx, groupId, s.fromMemberId, s.toMemberId, new Decimal(s.amount.toString()));
    }
    const { to, log } = transitions[action];
    const updated = await tx.settlement.update({
      where: { id },
      data: { status: to, confirmedAt: to === "CONFIRMED" ? new Date() : null },
      include: settlementInclude,
    });
    await logActivity(tx, { groupId, actorId: userId, action: log, entityId: id, before: { status: s.status }, after: { status: to } });
    const sum = `${s.amount.toFixed()} ${s.currency}`;
    const where = `in “${s.group.name}”`;
    if (action === "mark-paid") await enqueue(tx, "SETTLEMENT_REQUESTED", [s.to.userId], `${nameOf(s.from.user)} says they paid you ${sum} ${where}. Please confirm.`);
    if (action === "confirm") await enqueue(tx, "SETTLEMENT_RESOLVED", [s.from.userId], `${nameOf(s.to.user)} confirmed your repayment of ${sum} ${where}.`);
    if (action === "reject") await enqueue(tx, "SETTLEMENT_RESOLVED", [s.from.userId], `${nameOf(s.to.user)} did not confirm your repayment of ${sum} ${where}.`);
    if (action === "cancel") await enqueue(tx, "SETTLEMENT_RESOLVED", [s.from.userId, s.to.userId].filter((u) => u !== userId), `A repayment of ${sum} ${where} was cancelled.`);
    return updated;
  });
  groupChanged(groupId);
  return toSettlementDto(row, userId);
}
