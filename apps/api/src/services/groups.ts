import { createHash, randomBytes } from "node:crypto";
import type { Group } from "@prisma/client";
import type { z } from "zod";
import type * as S from "@splitzy/shared";
import type { CurrencyCode, GroupDto, GroupSummaryDto } from "@splitzy/shared";
import type { Config } from "../config";
import { prisma, type Tx } from "../db";
import { AppError, conflict, forbidden, notFound, rule } from "../errors";
import { enqueue } from "../infra/notifications";
import { groupChanged } from "../infra/realtime";
import type { Storage } from "../infra/storage";
import {
  assertWritable, groupBalances, listMembers, logActivity, nameOf, requireMember, requireRole, withGroupLock,
} from "./access";

const summary = (g: Group, memberCount: number, myNet: string): GroupSummaryDto => ({
  id: g.id,
  name: g.name,
  description: g.description,
  category: g.category,
  baseCurrency: g.baseCurrency as CurrencyCode,
  hasCover: g.coverKey !== null,
  archived: g.archivedAt !== null,
  updatedAt: g.updatedAt.toISOString(),
  memberCount,
  myNet,
});

export async function listGroups(userId: string, q: z.infer<typeof S.listGroupsQuery>) {
  const rows = await prisma.group.findMany({
    where: {
      members: { some: { userId, leftAt: null } },
      archivedAt: q.archived === "true" ? { not: null } : null,
      category: q.category,
      name: q.search ? { contains: q.search, mode: "insensitive" } : undefined,
    },
    include: { members: { where: { leftAt: null }, select: { id: true, userId: true } } },
    orderBy: q.sort === "name" ? [{ name: "asc" }, { id: "asc" }] : [{ updatedAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, q.limit);
  const data = await Promise.all(
    page.map(async (g) => {
      const me = g.members.find((m) => m.userId === userId)!;
      const balances = await groupBalances(prisma, g.id);
      return summary(g, g.members.length, balances.get(me.id)!.net.toFixed());
    }),
  );
  return { data, nextCursor: rows.length > q.limit ? page.at(-1)!.id : null };
}

export async function getGroup(groupId: string, userId: string): Promise<GroupDto> {
  const me = await requireMember(prisma, groupId, userId);
  const [members, balances, totals] = await Promise.all([
    listMembers(prisma, groupId),
    groupBalances(prisma, groupId),
    prisma.expense.aggregate({ where: { groupId, deletedAt: null }, _sum: { baseAmount: true } }),
  ]);
  const everExpenses = await prisma.expense.count({ where: { groupId } });
  return {
    ...summary(me.group, members.filter((m) => m.active).length, balances.get(me.id)!.net.toFixed()),
    myMemberId: me.id,
    myRole: me.role,
    members,
    totalSpent: totals._sum.baseAmount?.toFixed() ?? "0",
    hasExpenses: everExpenses > 0,
  };
}

export async function createGroup(userId: string, body: z.infer<typeof S.createGroupBody>) {
  const id = await prisma.$transaction(async (tx) => {
    const group = await tx.group.create({ data: { ...body, members: { create: { userId, role: "OWNER" } } } });
    await logActivity(tx, { groupId: group.id, actorId: userId, action: "GROUP_CREATED", entityId: group.id });
    return group.id;
  });
  return getGroup(id, userId);
}

export async function updateGroup(groupId: string, userId: string, body: z.infer<typeof S.updateGroupBody>) {
  await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    requireRole(me.role, ["OWNER", "ADMIN"]);
    assertWritable(me.group);
    if (body.baseCurrency && body.baseCurrency !== me.group.baseCurrency) {
      // Deleted expenses and settlements count too: their stored amounts are in the old currency.
      const used =
        (await tx.expense.count({ where: { groupId } })) + (await tx.settlement.count({ where: { groupId } }));
      if (used > 0) throw conflict("BASE_CURRENCY_LOCKED", "The group currency cannot change after expenses have been recorded");
    }
    await tx.group.update({ where: { id: groupId }, data: body });
    await logActivity(tx, { groupId, actorId: userId, action: "GROUP_UPDATED", entityId: groupId, after: body });
  });
  groupChanged(groupId);
  return getGroup(groupId, userId);
}

export async function setArchived(groupId: string, userId: string, archived: boolean) {
  await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    requireRole(me.role, ["OWNER"]);
    await tx.group.update({ where: { id: groupId }, data: { archivedAt: archived ? new Date() : null } });
    await logActivity(tx, { groupId, actorId: userId, action: archived ? "GROUP_ARCHIVED" : "GROUP_UNARCHIVED", entityId: groupId });
  });
  groupChanged(groupId);
  return getGroup(groupId, userId);
}

async function otherMemberUserIds(tx: Tx, groupId: string, exceptUserId: string) {
  const rows = await tx.groupMember.findMany({
    where: { groupId, leftAt: null, userId: { not: exceptUserId } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

async function assertCanDepart(tx: Tx, groupId: string, memberId: string) {
  const balances = await groupBalances(tx, groupId);
  if (!balances.get(memberId)!.net.isZero()) throw rule("UNSETTLED_BALANCE", "Balances must be settled first");
  const open = await tx.settlement.count({
    where: {
      groupId,
      status: { in: ["PENDING", "AWAITING_CONFIRMATION"] },
      OR: [{ fromMemberId: memberId }, { toMemberId: memberId }],
    },
  });
  if (open > 0) throw rule("OPEN_SETTLEMENTS", "Confirm, reject or cancel the open repayments first");
}

export async function changeRole(groupId: string, memberId: string, userId: string, role: S.Role) {
  await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    requireRole(me.role, ["OWNER"]);
    assertWritable(me.group);
    const target = await tx.groupMember.findFirst({ where: { id: memberId, groupId, leftAt: null } });
    if (!target) throw notFound("Member");
    if (target.id === me.id) throw rule("OWN_ROLE", "Transfer ownership to another member instead");
    if (role === "OWNER") await tx.groupMember.update({ where: { id: me.id }, data: { role: "ADMIN" } });
    await tx.groupMember.update({ where: { id: target.id }, data: { role } });
    await logActivity(tx, { groupId, actorId: userId, action: "MEMBER_ROLE_CHANGED", entityId: target.id, before: { role: target.role }, after: { role } });
    await enqueue(tx, "MEMBERSHIP", [target.userId], `Your role in “${me.group.name}” is now ${role.toLowerCase()}.`);
  });
  groupChanged(groupId);
  return getGroup(groupId, userId);
}

export async function removeMember(groupId: string, memberId: string, userId: string) {
  const removedUserId = await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    requireRole(me.role, ["OWNER", "ADMIN"]);
    assertWritable(me.group);
    const target = await tx.groupMember.findFirst({ where: { id: memberId, groupId, leftAt: null } });
    if (!target) throw notFound("Member");
    if (target.id === me.id) throw rule("USE_LEAVE", "Use “Leave group” to remove yourself");
    if (me.role === "ADMIN" && target.role !== "MEMBER") throw forbidden("Admins can only remove members");
    await assertCanDepart(tx, groupId, target.id);
    await tx.groupMember.update({ where: { id: target.id }, data: { leftAt: new Date(), role: "MEMBER" } });
    // Otherwise the removed person could walk back in with a link they already have.
    await tx.groupInvitation.updateMany({ where: { groupId, revokedAt: null }, data: { revokedAt: new Date() } });
    await logActivity(tx, { groupId, actorId: userId, action: "MEMBER_REMOVED", entityId: target.id });
    await enqueue(tx, "MEMBERSHIP", [target.userId], `You were removed from “${me.group.name}”.`);
    return target.userId;
  });
  groupChanged(groupId, [removedUserId]);
}

export async function leaveGroup(groupId: string, userId: string) {
  await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    assertWritable(me.group);
    const others = await otherMemberUserIds(tx, groupId, userId);
    if (me.role === "OWNER" && others.length > 0) throw rule("OWNER_MUST_TRANSFER", "Transfer ownership to another member before leaving");
    await assertCanDepart(tx, groupId, me.id);
    await tx.groupMember.update({ where: { id: me.id }, data: { leftAt: new Date(), role: "MEMBER" } });
    if (others.length === 0) await tx.group.update({ where: { id: groupId }, data: { archivedAt: new Date() } });
    await logActivity(tx, { groupId, actorId: userId, action: "MEMBER_LEFT", entityId: me.id });
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    await enqueue(tx, "MEMBERSHIP", others, `${nameOf(user)} left “${me.group.name}”.`);
  });
  groupChanged(groupId, [userId]);
}

// ---------- invitations ----------

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createInvitation(config: Config, groupId: string, userId: string) {
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  await withGroupLock(groupId, async (tx) => {
    const me = await requireMember(tx, groupId, userId);
    requireRole(me.role, ["OWNER", "ADMIN"]);
    assertWritable(me.group);
    await tx.groupInvitation.create({ data: { groupId, createdById: userId, tokenHash: hashToken(token), expiresAt } });
  });
  const app = config.MINI_APP_NAME ? `/${config.MINI_APP_NAME}` : "";
  return { token, url: `https://t.me/${config.BOT_USERNAME}${app}?startapp=inv_${token}`, expiresAt: expiresAt.toISOString() };
}

export async function revokeInvitations(groupId: string, userId: string) {
  const me = await requireMember(prisma, groupId, userId);
  requireRole(me.role, ["OWNER", "ADMIN"]);
  await prisma.groupInvitation.updateMany({ where: { groupId, revokedAt: null }, data: { revokedAt: new Date() } });
}

const invalidInvite = () => new AppError(410, "INVITATION_INVALID", "This invite link is invalid or has expired");

export async function previewInvitation(token: string, userId: string) {
  const inv = await prisma.groupInvitation.findFirst({
    where: { tokenHash: hashToken(token), revokedAt: null, expiresAt: { gt: new Date() }, group: { archivedAt: null } },
    include: { group: { include: { members: { where: { leftAt: null }, select: { userId: true } } } }, createdBy: true },
  });
  if (!inv) throw invalidInvite();
  return {
    groupId: inv.groupId,
    name: inv.group.name,
    category: inv.group.category,
    memberCount: inv.group.members.length,
    invitedBy: nameOf(inv.createdBy),
    alreadyMember: inv.group.members.some((m) => m.userId === userId),
  };
}

export async function acceptInvitation(token: string, userId: string) {
  const found = await prisma.groupInvitation.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!found) throw invalidInvite();
  const { groupId } = found;
  await withGroupLock(groupId, async (tx) => {
    // Re-read under the lock: it may have been revoked while we waited.
    const inv = await tx.groupInvitation.findFirst({
      where: { id: found.id, revokedAt: null, expiresAt: { gt: new Date() }, group: { archivedAt: null } },
      include: { group: true },
    });
    if (!inv) throw invalidInvite();
    const existing = await tx.groupMember.findUnique({ where: { groupId_userId: { groupId, userId } } });
    if (existing && !existing.leftAt) return;
    const member = existing
      ? await tx.groupMember.update({ where: { id: existing.id }, data: { leftAt: null, role: "MEMBER", joinedAt: new Date() } })
      : await tx.groupMember.create({ data: { groupId, userId } });
    await logActivity(tx, { groupId, actorId: userId, action: "MEMBER_JOINED", entityId: member.id });
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const others = await otherMemberUserIds(tx, groupId, userId);
    const text = `${nameOf(user)} joined “${inv.group.name}”.`;
    await enqueue(tx, "INVITATIONS", others.filter((id) => id === inv.createdById), text);
    await enqueue(tx, "MEMBERSHIP", others.filter((id) => id !== inv.createdById), text);
  });
  groupChanged(groupId);
  return getGroup(groupId, userId);
}

// ---------- cover image ----------

export async function setCover(storage: Storage, groupId: string, userId: string, image: Buffer | null) {
  const me = await requireMember(prisma, groupId, userId);
  requireRole(me.role, ["OWNER", "ADMIN"]);
  assertWritable(me.group);
  const key = image ? await storage.put(image) : null;
  let previous: string | null = null;
  try {
    await withGroupLock(groupId, async (tx) => {
      const fresh = await requireMember(tx, groupId, userId);
      requireRole(fresh.role, ["OWNER", "ADMIN"]);
      assertWritable(fresh.group);
      previous = fresh.group.coverKey;
      await tx.group.update({ where: { id: groupId }, data: { coverKey: key } });
    });
  } catch (e) {
    if (key) await storage.delete(key);
    throw e;
  }
  if (previous) await storage.delete(previous);
  groupChanged(groupId);
}

export async function getCover(storage: Storage, groupId: string, userId: string) {
  const me = await requireMember(prisma, groupId, userId);
  if (!me.group.coverKey) throw notFound("Cover");
  return storage.get(me.group.coverKey);
}
