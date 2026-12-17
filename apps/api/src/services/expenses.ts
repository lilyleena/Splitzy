import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import type * as S from "@splitzy/shared";
import type { CurrencyCode, ExpenseDto, ExpenseHistoryDto, Role } from "@splitzy/shared";
import { prisma, type Db, type Tx } from "../db";
import { forbidden, notFound, rule } from "../errors";
import { computeExpense, type ComputedExpense } from "../domain/expense";
import { Decimal } from "../domain/money";
import { enqueue } from "../infra/notifications";
import { getRate } from "../infra/rates";
import { groupChanged } from "../infra/realtime";
import type { Storage } from "../infra/storage";
import {
  assertFormerMembersSettled, assertWritable, logActivity, nameOf, requireMember, withGroupLock,
} from "./access";

type Body = z.infer<typeof S.expenseBody>;

export const expenseInclude = {
  group: true,
  payers: { include: { member: { include: { user: true } } }, orderBy: { memberId: "asc" } },
  splits: { include: { member: { include: { user: true } } }, orderBy: { memberId: "asc" } },
} satisfies Prisma.ExpenseInclude;
type Row = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

const canEdit = (e: { createdById: string }, userId: string, role: Role) => e.createdById === userId || role !== "MEMBER";

export function toExpenseDto(e: Row, userId: string, role: Role): ExpenseDto {
  return {
    id: e.id,
    groupId: e.groupId,
    groupName: e.group.name,
    title: e.title,
    description: e.description,
    category: e.category,
    splitMethod: e.splitMethod,
    expenseDate: e.expenseDate.toISOString().slice(0, 10),
    amount: e.amount.toFixed(),
    currency: e.currency as CurrencyCode,
    exchangeRate: e.exchangeRate.toFixed(),
    rateSource: e.rateSource,
    baseAmount: e.baseAmount.toFixed(),
    baseCurrency: e.group.baseCurrency as CurrencyCode,
    hasReceipt: e.receiptKey !== null,
    canEdit: !e.group.archivedAt && canEdit(e, userId, role),
    updatedAt: e.updatedAt.toISOString(),
    payers: e.payers.map((p) => ({ memberId: p.memberId, name: nameOf(p.member.user), amount: p.amount.toFixed(), baseAmount: p.baseAmount.toFixed() })),
    splits: e.splits.map((s) => ({ memberId: s.memberId, name: nameOf(s.member.user), amount: s.amount.toFixed(), baseAmount: s.baseAmount.toFixed(), percentage: s.percentage?.toFixed() ?? null })),
  };
}

function snapshot(e: Row) {
  const { title, description, category, splitMethod, expenseDate, amount, currency, exchangeRate, baseAmount, payers, splits } =
    toExpenseDto(e, "", "MEMBER");
  return { title, description, category, splitMethod, expenseDate, amount, currency, exchangeRate, baseAmount, payers, splits };
}

/** Locate a live expense the caller is allowed to see. */
async function load(db: Db, id: string, userId: string) {
  const expense = await db.expense.findFirst({
    where: { id, deletedAt: null, group: { members: { some: { userId, leftAt: null } } } },
    include: expenseInclude,
  });
  if (!expense) throw notFound("Expense");
  const me = await requireMember(db, expense.groupId, userId);
  return { expense, me };
}

async function resolveRate(body: Body, baseCurrency: CurrencyCode, existing?: Row) {
  if (body.currency === baseCurrency) return { rate: new Decimal(1), source: "IDENTITY" as const };
  if (body.exchangeRate) {
    const rate = new Decimal(body.exchangeRate);
    const unchanged = existing && existing.currency === body.currency && rate.eq(existing.exchangeRate.toString());
    return { rate, source: unchanged ? existing.rateSource : ("MANUAL" as const) };
  }
  // An edit never picks up a new rate on its own.
  if (existing && existing.currency === body.currency) {
    return { rate: new Decimal(existing.exchangeRate.toString()), source: existing.rateSource };
  }
  return { rate: await getRate(body.currency, baseCurrency), source: "PROVIDER" as const };
}

function compute(body: Body, baseCurrency: CurrencyCode, rate: Decimal) {
  return computeExpense({ amount: body.amount, currency: body.currency, baseCurrency, rate, payers: body.payers, split: body.split });
}

async function assertMembersUsable(tx: Tx, groupId: string, c: ComputedExpense, existing?: Row) {
  const ids = [...new Set([...c.payers, ...c.splits].map((l) => l.memberId))];
  const already = new Set(existing ? [...existing.payers, ...existing.splits].map((l) => l.memberId) : []);
  const members = await tx.groupMember.findMany({ where: { groupId, id: { in: ids } }, select: { id: true, leftAt: true } });
  if (members.length !== ids.length || members.some((m) => m.leftAt && !already.has(m.id))) {
    throw rule("INVALID_MEMBER", "Every payer and participant must be a current member of this group");
  }
}

const lines = (c: ComputedExpense) => ({
  payers: { create: c.payers.map((p) => ({ memberId: p.memberId, amount: p.amount.toFixed(), baseAmount: p.baseAmount.toFixed() })) },
  splits: { create: c.splits.map((s) => ({ memberId: s.memberId, amount: s.amount.toFixed(), baseAmount: s.baseAmount.toFixed(), percentage: s.percentage?.toFixed() ?? null })) },
});

function fields(body: Body, c: ComputedExpense, rate: Decimal, source: "IDENTITY" | "PROVIDER" | "MANUAL") {
  return {
    title: body.title,
    description: body.description,
    category: body.category,
    splitMethod: body.split.method,
    expenseDate: new Date(body.expenseDate),
    currency: body.currency,
    amount: c.amount.toFixed(),
    baseAmount: c.baseAmount.toFixed(),
    exchangeRate: rate.toFixed(),
    rateSource: source,
  };
}

async function notifyOthers(tx: Tx, type: "EXPENSE_CREATED" | "EXPENSE_CHANGED", groupId: string, userId: string, verb: string, title: string, groupName: string) {
  const [actor, members] = await Promise.all([
    tx.user.findUniqueOrThrow({ where: { id: userId } }),
    tx.groupMember.findMany({ where: { groupId, leftAt: null, userId: { not: userId } }, select: { userId: true } }),
  ]);
  await enqueue(tx, type, members.map((m) => m.userId), `${nameOf(actor)} ${verb} “${title}” in “${groupName}”.`);
}

export async function listExpenses(groupId: string, userId: string, q: z.infer<typeof S.listExpensesQuery>) {
  const me = await requireMember(prisma, groupId, userId);
  const dir = q.sort === "oldest" ? "asc" : "desc";
  const rows = await prisma.expense.findMany({
    where: {
      groupId,
      deletedAt: null,
      category: q.category,
      title: q.search ? { contains: q.search, mode: "insensitive" } : undefined,
      expenseDate: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined },
    },
    include: expenseInclude,
    orderBy: [{ expenseDate: dir }, { createdAt: dir }, { id: dir }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, q.limit);
  return { data: page.map((e) => toExpenseDto(e, userId, me.role)), nextCursor: rows.length > q.limit ? page.at(-1)!.id : null };
}

export async function getExpense(id: string, userId: string) {
  const { expense, me } = await load(prisma, id, userId);
  return toExpenseDto(expense, userId, me.role);
}

export async function createExpense(groupId: string, userId: string, body: Body) {
  const pre = await requireMember(prisma, groupId, userId);
  const base = pre.group.baseCurrency as CurrencyCode;
  // Resolved before taking the lock: it may involve a network call.
  const { rate, source } = await resolveRate(body, base);

  const id = await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    assertWritable(me.group);
    if (me.group.baseCurrency !== base) throw rule("BASE_CURRENCY_CHANGED", "The group currency just changed. Try again.");
    const c = compute(body, base, rate);
    await assertMembersUsable(tx, groupId, c);
    const created = await tx.expense.create({
      data: { groupId, createdById: userId, ...fields(body, c, rate, source), ...lines(c) },
      include: expenseInclude,
    });
    await tx.group.update({ where: { id: groupId }, data: { updatedAt: new Date() } });
    await logActivity(tx, { groupId, actorId: userId, action: "EXPENSE_CREATED", entityId: created.id, after: snapshot(created) });
    await notifyOthers(tx, "EXPENSE_CREATED", groupId, userId, "added", body.title, me.group.name);
    return created.id;
  });
  groupChanged(groupId);
  return getExpense(id, userId);
}

export async function updateExpense(id: string, userId: string, body: Body) {
  const pre = await load(prisma, id, userId);
  const groupId = pre.expense.groupId;
  const base = pre.expense.group.baseCurrency as CurrencyCode;
  if (!canEdit(pre.expense, userId, pre.me.role)) throw forbidden();
  const fetched = await resolveRate(body, base, pre.expense);

  await withGroupLock(groupId, async (tx) => {
    const { expense, me } = await load(tx, id, userId);
    if (!canEdit(expense, userId, me.role)) throw forbidden();
    assertWritable(me.group);
    // Re-resolve against the locked row, so a concurrent manual rate edit is not overwritten.
    const keep = !body.exchangeRate && expense.currency === body.currency && body.currency !== base;
    const rate = keep ? new Decimal(expense.exchangeRate.toString()) : fetched.rate;
    const source = keep ? expense.rateSource : fetched.source;
    const c = compute(body, base, rate);
    await assertMembersUsable(tx, groupId, c, expense);
    await tx.expensePayer.deleteMany({ where: { expenseId: id } });
    await tx.expenseSplit.deleteMany({ where: { expenseId: id } });
    const updated = await tx.expense.update({
      where: { id },
      data: { ...fields(body, c, rate, source), ...lines(c) },
      include: expenseInclude,
    });
    await assertFormerMembersSettled(tx, groupId);
    await tx.group.update({ where: { id: groupId }, data: { updatedAt: new Date() } });
    await logActivity(tx, { groupId, actorId: userId, action: "EXPENSE_UPDATED", entityId: id, before: snapshot(expense), after: snapshot(updated) });
    await notifyOthers(tx, "EXPENSE_CHANGED", groupId, userId, "edited", body.title, me.group.name);
  });
  groupChanged(groupId);
  return getExpense(id, userId);
}

export async function deleteExpense(id: string, userId: string) {
  const groupId = (await load(prisma, id, userId)).expense.groupId;
  await withGroupLock(groupId, async (tx) => {
    const { expense, me } = await load(tx, id, userId);
    if (!canEdit(expense, userId, me.role)) throw forbidden();
    assertWritable(me.group);
    await tx.expense.update({ where: { id }, data: { deletedAt: new Date() } });
    await assertFormerMembersSettled(tx, groupId);
    await logActivity(tx, { groupId, actorId: userId, action: "EXPENSE_DELETED", entityId: id, before: snapshot(expense) });
    await notifyOthers(tx, "EXPENSE_CHANGED", groupId, userId, "deleted", expense.title, me.group.name);
  });
  groupChanged(groupId);
}

export async function expenseHistory(id: string, userId: string): Promise<ExpenseHistoryDto> {
  await load(prisma, id, userId);
  const rows = await prisma.activityLog.findMany({
    where: { entityId: id },
    include: { actor: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    actor: nameOf(r.actor),
    createdAt: r.createdAt.toISOString(),
    before: r.before as Record<string, unknown> | null,
    after: r.after as Record<string, unknown> | null,
  }));
}

export async function setReceipt(storage: Storage, id: string, userId: string, image: Buffer | null) {
  const pre = await load(prisma, id, userId);
  const groupId = pre.expense.groupId;
  if (!canEdit(pre.expense, userId, pre.me.role)) throw forbidden();
  assertWritable(pre.me.group);
  const key = image ? await storage.put(image) : null;
  try {
    await withGroupLock(groupId, async (tx) => {
      const { expense, me } = await load(tx, id, userId);
      if (!canEdit(expense, userId, me.role)) throw forbidden();
      assertWritable(me.group);
      await tx.expense.update({ where: { id }, data: { receiptKey: key } });
      // Replaced files are kept: the audit trail refers to them.
      await logActivity(tx, { groupId, actorId: userId, action: "RECEIPT_CHANGED", entityId: id, before: { receiptKey: expense.receiptKey }, after: { receiptKey: key } });
    });
  } catch (e) {
    if (key) await storage.delete(key);
    throw e;
  }
  groupChanged(groupId);
}

export async function getReceipt(storage: Storage, id: string, userId: string) {
  const { expense } = await load(prisma, id, userId);
  if (!expense.receiptKey) throw notFound("Receipt");
  return storage.get(expense.receiptKey);
}
