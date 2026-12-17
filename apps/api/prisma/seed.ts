/**
 * Development data. Sign in on the dev login screen with Test Telegram ID 1001 (Sokha),
 * 1002 (Dara), 1003 (Mealea) or 1004 (Vibol). Re-running replaces all data.
 */
import type { CurrencyCode, ExpenseCategory, SplitInput } from "@splitzy/shared";
import { computeExpense, Decimal } from "@splitzy/shared";
import { prisma } from "../src/db";

const url = new URL(process.env.DATABASE_URL ?? "");
if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
  throw new Error("The seed script wipes data and only runs against a local development database");
}

await prisma.$executeRawUnsafe(
  `TRUNCATE "User", "Group", "GroupMember", "GroupInvitation", "Expense", "ExpensePayer", "ExpenseSplit", "Settlement", "ExchangeRate", "Notification", "ActivityLog" CASCADE`,
);

const names = ["Sokha", "Dara", "Mealea", "Vibol"];
const users = await Promise.all(
  names.map((firstName, i) => prisma.user.create({ data: { telegramId: BigInt(1001 + i), firstName, username: firstName.toLowerCase() } })),
);

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

async function group(name: string, category: "TRIP" | "ROOMMATES", base: CurrencyCode, description: string, size: number) {
  const g = await prisma.group.create({
    data: {
      name, category, description, baseCurrency: base,
      members: { create: users.slice(0, size).map((u, i) => ({ userId: u.id, role: i === 0 ? "OWNER" : i === 1 ? "ADMIN" : "MEMBER" })) },
    },
    include: { members: true },
  });
  const m = users.slice(0, size).map((u) => g.members.find((x) => x.userId === u.id)!.id);
  return { id: g.id, base, m };
}

type G = Awaited<ReturnType<typeof group>>;
async function expense(
  g: G, title: string, category: ExpenseCategory, ago: number, amount: string, payer: number,
  opts: { currency?: CurrencyCode; rate?: string; split?: SplitInput } = {},
) {
  const currency = opts.currency ?? g.base;
  const split: SplitInput = opts.split ?? { method: "EQUAL", memberIds: g.m };
  const rate = new Decimal(opts.rate ?? 1);
  const c = computeExpense({ amount, currency, baseCurrency: g.base, rate, split, payers: [{ memberId: g.m[payer]!, amount }] });
  const e = await prisma.expense.create({
    data: {
      groupId: g.id, createdById: users[payer]!.id, title, category, splitMethod: split.method,
      expenseDate: daysAgo(ago), createdAt: daysAgo(ago), currency, amount: c.amount.toFixed(), baseAmount: c.baseAmount.toFixed(),
      exchangeRate: rate.toFixed(), rateSource: currency === g.base ? "IDENTITY" : "MANUAL",
      payers: { create: c.payers.map((p) => ({ memberId: p.memberId, amount: p.amount.toFixed(), baseAmount: p.baseAmount.toFixed() })) },
      splits: { create: c.splits.map((s) => ({ memberId: s.memberId, amount: s.amount.toFixed(), baseAmount: s.baseAmount.toFixed(), percentage: s.percentage?.toFixed() ?? null })) },
    },
  });
  await prisma.activityLog.create({ data: { groupId: g.id, actorId: users[payer]!.id, action: "EXPENSE_CREATED", entityId: e.id, createdAt: daysAgo(ago) } });
}

const trip = await group("Kampot weekend", "TRIP", "USD", "Three days of pepper farms and river swims", 4);
await expense(trip, "Riverside guesthouse", "ACCOMMODATION", 40, "186.00", 0);
await expense(trip, "Van from Phnom Penh", "TRANSPORTATION", 39, "60.00", 1);
await expense(trip, "Crab market lunch", "FOOD_DRINKS", 12, "47.50", 2);
await expense(trip, "Kayak rental", "ENTERTAINMENT", 11, "32.00", 3, {
  split: { method: "UNEQUAL", shares: [{ memberId: trip.m[0]!, amount: "12.00" }, { memberId: trip.m[3]!, amount: "20.00" }] },
});
await expense(trip, "Snacks and coconuts", "GROCERIES", 10, "82000", 0, { currency: "KHR", rate: "0.000244" });

const flat = await group("Flat 4B", "ROOMMATES", "KHR", "Rent is separate. Everything else goes here.", 3);
await expense(flat, "Electricity, November", "UTILITIES", 16, "312000", 1);
await expense(flat, "Weekly groceries", "GROCERIES", 5, "186500", 0);
await expense(flat, "Internet", "UTILITIES", 3, "100000", 2, {
  split: { method: "PERCENTAGE", shares: [{ memberId: flat.m[0]!, percentage: "40" }, { memberId: flat.m[1]!, percentage: "30" }, { memberId: flat.m[2]!, percentage: "30" }] },
});

await prisma.settlement.create({
  data: { groupId: trip.id, createdById: users[1]!.id, fromMemberId: trip.m[1]!, toMemberId: trip.m[0]!, amount: "15.00", currency: "USD", status: "AWAITING_CONFIRMATION", note: "ABA transfer" },
});

console.log("Seeded 4 users, 2 groups, 8 expenses and 1 pending repayment.");
await prisma.$disconnect();
