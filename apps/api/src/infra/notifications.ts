import type { NotificationType } from "@prisma/client";
import type { NotificationPrefsDto } from "@splitzy/shared";
import { prisma, type Tx } from "../db";

export const DEFAULT_PREFS: NotificationPrefsDto = {
  INVITATIONS: true,
  EXPENSE_CREATED: true,
  EXPENSE_CHANGED: true,
  SETTLEMENT_REQUESTED: true,
  SETTLEMENT_RESOLVED: true,
  MEMBERSHIP: true,
};

export const prefsOf = (stored: unknown): NotificationPrefsDto => ({
  ...DEFAULT_PREFS,
  ...(stored as Partial<NotificationPrefsDto>),
});

/** Insert outbox rows in the caller's transaction, skipping users who opted out. */
export async function enqueue(tx: Tx, type: NotificationType, userIds: string[], text: string) {
  if (userIds.length === 0) return;
  const users = await tx.user.findMany({
    where: { id: { in: [...new Set(userIds)] } },
    select: { id: true, notificationPrefs: true },
  });
  const data = users
    .filter((u) => prefsOf(u.notificationPrefs)[type])
    .map((u) => ({ userId: u.id, type, text }));
  if (data.length) await tx.notification.createMany({ data });
}

type Send = (chatId: string, text: string) => Promise<{ status: number }>;

const telegramSend =
  (botToken: string): Send =>
  async (chatId, text) => {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status };
  };

export async function deliverDue(send: Send) {
  const due = await prisma.notification.findMany({
    where: { status: "QUEUED", nextAttemptAt: { lte: new Date() } },
    include: { user: { select: { telegramId: true } } },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  for (const n of due) {
    let status = 0;
    try {
      status = (await send(n.user.telegramId.toString(), n.text)).status;
    } catch {
      // Network failure: retried below. The error is not logged because it can contain the bot URL.
    }
    const attempts = n.attempts + 1;
    // 400/403: the user never started the bot or blocked it. Retrying will not help.
    const permanent = status === 400 || status === 403 || attempts >= 5;
    await prisma.notification.update({
      where: { id: n.id },
      data:
        status === 200
          ? { status: "SENT", attempts }
          : permanent
            ? { status: "FAILED", attempts }
            : { attempts, nextAttemptAt: new Date(Date.now() + 2 ** attempts * 15_000) },
    });
  }
}

export function startNotificationWorker(botToken: string) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await deliverDue(telegramSend(botToken));
    } catch (e) {
      console.error("Notification worker failed:", e instanceof Error ? e.name : "unknown error");
    } finally {
      running = false;
    }
  }, 5_000);
  timer.unref();
  return () => clearInterval(timer);
}
