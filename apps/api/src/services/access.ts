import type { ActivityAction, Prisma } from "@prisma/client";
import type { CurrencyCode, MemberDto, UserDto } from "@splitzy/shared";
import type { User } from "@prisma/client";
import { prisma, type Db, type Tx } from "../db";
import { AppError, forbidden, notFound, rule } from "../errors";
import { computeBalances, type MemberBalance } from "../domain/balances";
import { Decimal } from "../domain/money";

type Named = Pick<User, "displayName" | "firstName" | "lastName">;
export const nameOf = (u: Named) => u.displayName || [u.firstName, u.lastName].filter(Boolean).join(" ");

export const toUserDto = (u: User): UserDto => ({
  id: u.id,
  username: u.username,
  firstName: u.firstName,
  lastName: u.lastName,
  photoUrl: u.photoUrl,
  displayName: u.displayName,
  name: nameOf(u),
  preferredCurrency: u.preferredCurrency as CurrencyCode,
  theme: u.theme,
});

/** The caller's active membership. Non-members get the same 404 as a missing group. */
export async function requireMember(db: Db, groupId: string, userId: string) {
  const member = await db.groupMember.findFirst({
    where: { groupId, userId, leftAt: null },
    include: { group: true },
  });
  if (!member) throw notFound("Group");
  return member;
}

export function requireRole(role: string, allowed: string[]) {
  if (!allowed.includes(role)) throw forbidden();
}

export function assertWritable(group: { archivedAt: Date | null }) {
  if (group.archivedAt) throw new AppError(409, "GROUP_ARCHIVED", "This group is archived and read-only");
}

/**
 * Run `fn` in a transaction holding a row lock on the group. Every write that can change
 * balances or membership goes through here, so those writes are serialized per group.
 */
export function withGroupLock<T>(groupId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Group" WHERE id = ${groupId}::uuid FOR UPDATE`;
      if (rows.length === 0) throw notFound("Group");
      return fn(tx);
    },
    { maxWait: 10_000, timeout: 15_000 },
  );
}

export async function listMembers(db: Db, groupId: string): Promise<MemberDto[]> {
  const rows = await db.groupMember.findMany({
    where: { groupId },
    include: { user: true },
    orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
  });
  return rows.map((m) => ({
    id: m.id,
    userId: m.userId,
    name: nameOf(m.user),
    username: m.user.username,
    photoUrl: m.user.photoUrl,
    role: m.role,
    active: m.leftAt === null,
  }));
}

export async function groupBalances(db: Db, groupId: string): Promise<Map<string, MemberBalance>> {
  const live = { expense: { groupId, deletedAt: null } };
  const [members, paid, share, settlements] = [
    await db.groupMember.findMany({ where: { groupId }, select: { id: true } }),
    await db.expensePayer.groupBy({ by: ["memberId"], where: live, _sum: { baseAmount: true } }),
    await db.expenseSplit.groupBy({ by: ["memberId"], where: live, _sum: { baseAmount: true } }),
    await db.settlement.findMany({ where: { groupId, status: "CONFIRMED" } }),
  ];
  const entry = (r: { memberId: string; _sum: { baseAmount: Prisma.Decimal | null } }) => ({
    memberId: r.memberId,
    amount: new Decimal(r._sum.baseAmount?.toString() ?? 0),
  });
  return computeBalances({
    memberIds: members.map((m) => m.id),
    paid: paid.map(entry),
    share: share.map(entry),
    settlements: settlements.map((s) => ({ from: s.fromMemberId, to: s.toMemberId, amount: new Decimal(s.amount.toString()) })),
  });
}

/** Call after changing expenses, inside the group lock: former members must stay settled. */
export async function assertFormerMembersSettled(tx: Tx, groupId: string) {
  const former = await tx.groupMember.findMany({ where: { groupId, leftAt: { not: null } }, select: { id: true } });
  if (former.length === 0) return;
  const balances = await groupBalances(tx, groupId);
  if (former.some((m) => !balances.get(m.id)!.net.isZero())) {
    throw rule("FORMER_MEMBER_BALANCE", "This change would leave a balance for someone who is no longer in the group");
  }
}

export function logActivity(
  tx: Tx,
  data: { groupId: string; actorId: string; action: ActivityAction; entityId: string; before?: unknown; after?: unknown },
) {
  return tx.activityLog.create({
    data: {
      groupId: data.groupId,
      actorId: data.actorId,
      action: data.action,
      entityId: data.entityId,
      before: data.before as Prisma.InputJsonValue | undefined,
      after: data.after as Prisma.InputJsonValue | undefined,
    },
  });
}
