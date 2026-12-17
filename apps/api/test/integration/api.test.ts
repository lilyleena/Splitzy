import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { io as connect } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { loadConfig } from "../../src/config";
import { prisma } from "../../src/db";
import { Decimal } from "../../src/domain/money";
import { deliverDue } from "../../src/infra/notifications";
import { setRateProvider } from "../../src/infra/rates";
import { attachRealtime } from "../../src/infra/realtime";

const uploads = mkdtempSync(path.join(tmpdir(), "splitzy-test-"));
const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: process.env.DATABASE_URL,
  JWT_SECRET: "test-secret-that-is-at-least-32-characters",
  BOT_TOKEN: "123456:INTEGRATION",
  ALLOW_MOCK_AUTH: "true",
  UPLOAD_DIR: uploads,
  RATE_LIMIT_PER_MINUTE: "100000",
});
const app = createApp(config);
const http = () => request(app);

type Person = { token: string; id: string };
let seq = 1000;
async function person(name: string): Promise<Person> {
  const res = await http().post("/api/v1/auth/mock").send({ telegramId: ++seq, firstName: name }).expect(200);
  return { token: res.body.data.token, id: res.body.data.user.id };
}
function as(p: Person) {
  const auth = { Authorization: `Bearer ${p.token}` };
  return {
    get: (u: string) => http().get(`/api/v1${u}`).set(auth),
    post: (u: string, body: object = {}) => http().post(`/api/v1${u}`).set(auth).send(body),
    patch: (u: string, body: object) => http().patch(`/api/v1${u}`).set(auth).send(body),
    del: (u: string) => http().delete(`/api/v1${u}`).set(auth),
    upload: (u: string, data: Buffer, name: string) => http().put(`/api/v1${u}`).set(auth).attach("file", data, name),
  };
}

let alice: Person, bob: Person, carol: Person, mallory: Person;
let groupId: string;
let m: { alice: string; bob: string; carol: string };

async function join(p: Person) {
  const inv = await as(alice).post(`/groups/${groupId}/invitations`).expect(200);
  const res = await as(p).post("/invitations/accept", { token: inv.body.data.token }).expect(200);
  return res.body.data.myMemberId as string;
}
function expenseBody(over: Record<string, unknown> = {}) {
  return {
    title: "Dinner", amount: "90.00", currency: "USD", category: "FOOD_DRINKS", expenseDate: "2026-12-10",
    payers: [{ memberId: m.alice, amount: "90.00" }],
    split: { method: "EQUAL", memberIds: [m.alice, m.bob, m.carol] },
    ...over,
  };
}
const addExpense = async (over: Record<string, unknown> = {}) =>
  (await as(alice).post(`/groups/${groupId}/expenses`, expenseBody(over)).expect(200)).body.data;
async function nets() {
  const res = await as(alice).get(`/groups/${groupId}/balances`).expect(200);
  return Object.fromEntries(res.body.data.members.map((x: any) => [x.memberId, x.net]));
}
const settle = (by: Person, from: string, to: string, amount: string, markPaid = false) =>
  as(by).post(`/groups/${groupId}/settlements`, { fromMemberId: from, toMemberId: to, amount, markPaid });

beforeEach(async () => {
  setRateProvider(null);
  await prisma.$executeRawUnsafe(
    `TRUNCATE "User", "Group", "GroupMember", "GroupInvitation", "Expense", "ExpensePayer", "ExpenseSplit", "Settlement", "ExchangeRate", "Notification", "ActivityLog" CASCADE`,
  );
  [alice, bob, carol, mallory] = await Promise.all(["Alice", "Bob", "Carol", "Mallory"].map(person)) as [Person, Person, Person, Person];
  const g = await as(alice).post("/groups", { name: "Kampot trip", category: "TRIP", baseCurrency: "USD" }).expect(200);
  groupId = g.body.data.id;
  m = { alice: g.body.data.myMemberId, bob: "", carol: "" };
  m.bob = await join(bob);
  m.carol = await join(carol);
});

afterAll(async () => {
  rmSync(uploads, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("authentication", () => {
  function initData(user: object) {
    const fields: Record<string, string> = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) };
    const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
    const secret = createHmac("sha256", "WebAppData").update(config.BOT_TOKEN).digest();
    return new URLSearchParams({ ...fields, hash: createHmac("sha256", secret).update(check).digest("hex") }).toString();
  }

  it("registers a user from signed initData and syncs the profile on return", async () => {
    const first = await http().post("/api/v1/auth/telegram").send({ initData: initData({ id: 777, first_name: "Dara" }) }).expect(200);
    const second = await http().post("/api/v1/auth/telegram").send({ initData: initData({ id: 777, first_name: "Dara", username: "dara" }) }).expect(200);
    expect(second.body.data.user.id).toBe(first.body.data.user.id);
    expect(second.body.data.user.username).toBe("dara");
  });
  it("rejects forged initData", async () => {
    const forged = new URLSearchParams({ user: JSON.stringify({ id: 1, first_name: "x" }), hash: "0".repeat(64) }).toString();
    await http().post("/api/v1/auth/telegram").send({ initData: forged }).expect(401);
  });
  it("requires a token", async () => {
    await http().get("/api/v1/groups").expect(401);
    await http().get("/api/v1/groups").set("Authorization", "Bearer nonsense").expect(401);
  });
  it("does not register the mock route unless enabled", async () => {
    const locked = createApp({ ...config, ALLOW_MOCK_AUTH: false });
    await request(locked).post("/api/v1/auth/mock").send({ telegramId: 1, firstName: "x" }).expect(404);
  });
});

describe("profile and preferences", () => {
  it("edits display name and reverts to the Telegram name", async () => {
    expect((await as(bob).patch("/users/me", { displayName: "Bobby" }).expect(200)).body.data.name).toBe("Bobby");
    expect((await as(bob).patch("/users/me", { displayName: null }).expect(200)).body.data.name).toBe("Bob");
  });
  it("ignores attempts to set protected fields", async () => {
    const res = await as(bob).patch("/users/me", { telegramId: 1, firstName: "Hacked" }).expect(200);
    expect(res.body.data.firstName).toBe("Bob");
  });
  it("merges notification preferences", async () => {
    await as(bob).patch("/notifications/preferences", { EXPENSE_CREATED: false }).expect(200);
    const res = await as(bob).get("/notifications/preferences").expect(200);
    expect(res.body.data).toMatchObject({ EXPENSE_CREATED: false, MEMBERSHIP: true });
  });
});

describe("groups, roles and invitations", () => {
  it("lists, searches and filters", async () => {
    await as(alice).post("/groups", { name: "Flat 4B", category: "ROOMMATES", baseCurrency: "KHR" }).expect(200);
    expect((await as(alice).get("/groups").expect(200)).body.data).toHaveLength(2);
    expect((await as(alice).get("/groups?search=kampot").expect(200)).body.data[0].name).toBe("Kampot trip");
    expect((await as(alice).get("/groups?category=ROOMMATES").expect(200)).body.data[0].name).toBe("Flat 4B");
    const p1 = await as(alice).get("/groups?limit=1&sort=name").expect(200);
    const p2 = await as(alice).get(`/groups?limit=1&sort=name&cursor=${p1.body.meta.nextCursor}`).expect(200);
    expect([p1.body.data[0].name, p2.body.data[0].name]).toEqual(["Flat 4B", "Kampot trip"]);
  });
  it("stores only a hash of the invite token", async () => {
    const inv = await as(alice).post(`/groups/${groupId}/invitations`).expect(200);
    expect(inv.body.data.url).toContain(`startapp=inv_${inv.body.data.token}`);
    expect(await prisma.groupInvitation.count({ where: { tokenHash: inv.body.data.token } })).toBe(0);
  });
  it("rejects expired and revoked invites", async () => {
    const inv = await as(alice).post(`/groups/${groupId}/invitations`).expect(200);
    const token = inv.body.data.token;
    expect((await as(mallory).post("/invitations/preview", { token }).expect(200)).body.data.name).toBe("Kampot trip");
    await prisma.groupInvitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    await as(mallory).post("/invitations/accept", { token }).expect(410);
    const fresh = await as(alice).post(`/groups/${groupId}/invitations`).expect(200);
    await as(alice).del(`/groups/${groupId}/invitations`).expect(200);
    await as(mallory).post("/invitations/accept", { token: fresh.body.data.token }).expect(410);
  });
  it("lets only owners and admins invite", async () => {
    await as(bob).post(`/groups/${groupId}/invitations`).expect(403);
    await as(alice).patch(`/groups/${groupId}/members/${m.bob}`, { role: "ADMIN" }).expect(200);
    await as(bob).post(`/groups/${groupId}/invitations`).expect(200);
  });
  it("lets admins remove members but not the owner or other admins", async () => {
    await as(alice).patch(`/groups/${groupId}/members/${m.bob}`, { role: "ADMIN" }).expect(200);
    await as(bob).del(`/groups/${groupId}/members/${m.alice}`).expect(403);
    await as(bob).del(`/groups/${groupId}/members/${m.carol}`).expect(200);
    await as(carol).get(`/groups/${groupId}`).expect(404);
  });
  it("revokes outstanding links when someone is removed", async () => {
    const inv = await as(alice).post(`/groups/${groupId}/invitations`).expect(200);
    await as(alice).del(`/groups/${groupId}/members/${m.carol}`).expect(200);
    await as(carol).post("/invitations/accept", { token: inv.body.data.token }).expect(410);
  });
  it("reuses the same membership on rejoin", async () => {
    await as(carol).post(`/groups/${groupId}/leave`).expect(200);
    expect(await join(carol)).toBe(m.carol);
  });
  it("requires an owner to transfer before leaving", async () => {
    await as(alice).post(`/groups/${groupId}/leave`).expect(422);
    const res = await as(alice).patch(`/groups/${groupId}/members/${m.bob}`, { role: "OWNER" }).expect(200);
    expect(res.body.data.myRole).toBe("ADMIN");
    await as(alice).post(`/groups/${groupId}/leave`).expect(200);
  });
  it("blocks leaving with an unsettled balance", async () => {
    await addExpense();
    const res = await as(bob).post(`/groups/${groupId}/leave`).expect(422);
    expect(res.body.error.code).toBe("UNSETTLED_BALANCE");
  });
  it("makes archived groups read-only, reversible by the owner only", async () => {
    const e = await addExpense();
    await as(bob).post(`/groups/${groupId}/archive`).expect(403);
    await as(alice).post(`/groups/${groupId}/archive`).expect(200);
    await as(alice).post(`/groups/${groupId}/expenses`, expenseBody()).expect(409);
    await as(alice).del(`/expenses/${e.id}`).expect(409);
    await settle(bob, m.bob, m.alice, "30").expect(409);
    await as(alice).post(`/groups/${groupId}/unarchive`).expect(200);
    await as(alice).del(`/expenses/${e.id}`).expect(200);
  });
  it("locks the base currency once an expense exists", async () => {
    await as(alice).patch(`/groups/${groupId}`, { baseCurrency: "THB" }).expect(200);
    await as(alice).patch(`/groups/${groupId}`, { baseCurrency: "USD" }).expect(200);
    await addExpense();
    await as(alice).patch(`/groups/${groupId}`, { baseCurrency: "KHR" }).expect(409);
  });
});

describe("cross-group access", () => {
  it("returns 404 to non-members on every group-scoped resource", async () => {
    const e = await addExpense();
    const s = (await settle(bob, m.bob, m.alice, "30", true).expect(200)).body.data;
    const x = as(mallory);
    const attempts = [
      x.get(`/groups/${groupId}`), x.patch(`/groups/${groupId}`, { name: "pwn" }),
      x.get(`/groups/${groupId}/expenses`), x.post(`/groups/${groupId}/expenses`, expenseBody()),
      x.get(`/groups/${groupId}/balances`), x.get(`/groups/${groupId}/settlements`),
      x.get(`/analytics/groups/${groupId}`), x.get(`/groups/${groupId}/cover`),
      x.get(`/expenses/${e.id}`), x.patch(`/expenses/${e.id}`, expenseBody()), x.del(`/expenses/${e.id}`),
      x.get(`/expenses/${e.id}/history`), x.get(`/expenses/${e.id}/receipt`),
      x.post(`/settlements/${s.id}/confirm`), x.post(`/settlements/${s.id}/cancel`),
      x.post(`/groups/${groupId}/invitations`), x.del(`/groups/${groupId}/members/${m.bob}`),
      x.post(`/groups/${groupId}/leave`),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status, `${res.request.method} ${res.request.url}`).toBe(404);
    expect((await x.get(`/analytics/activity?groupId=${groupId}`).expect(200)).body.data).toEqual([]);
  });
  it("rejects member ids from another group", async () => {
    const other = await as(mallory).post("/groups", { name: "Other", category: "OTHER", baseCurrency: "USD" }).expect(200);
    const foreign = other.body.data.myMemberId;
    const res = await as(alice).post(`/groups/${groupId}/expenses`, expenseBody({ split: { method: "EQUAL", memberIds: [m.alice, foreign] } })).expect(422);
    expect(res.body.error.code).toBe("INVALID_MEMBER");
  });
  it("answers 404, not 500, to malformed ids", async () => {
    await as(alice).get("/groups/not-a-uuid").expect(404);
  });
});

describe("expenses", () => {
  it("creates an equal split and derives balances", async () => {
    await addExpense();
    expect(await nets()).toEqual({ [m.alice]: "60", [m.bob]: "-30", [m.carol]: "-30" });
  });
  it("supports unequal and percentage splits", async () => {
    await addExpense({ split: { method: "UNEQUAL", shares: [{ memberId: m.bob, amount: "89.99" }, { memberId: m.carol, amount: "0.01" }] } });
    expect(await nets()).toEqual({ [m.alice]: "90", [m.bob]: "-89.99", [m.carol]: "-0.01" });
    const p = await addExpense({ split: { method: "PERCENTAGE", shares: [{ memberId: m.alice, percentage: "50" }, { memberId: m.bob, percentage: "50" }] } });
    expect(p.splits.map((s: any) => s.amount)).toEqual(["45", "45"]);
  });
  it("supports multiple payers", async () => {
    await addExpense({ payers: [{ memberId: m.alice, amount: "45" }, { memberId: m.bob, amount: "45" }] });
    expect(await nets()).toEqual({ [m.alice]: "15", [m.bob]: "15", [m.carol]: "-30" });
  });
  it("rejects splits that do not add up", async () => {
    const res = await as(alice).post(`/groups/${groupId}/expenses`, expenseBody({ split: { method: "UNEQUAL", shares: [{ memberId: m.bob, amount: "89.99" }] } })).expect(422);
    expect(res.body.error.code).toBe("SPLIT_MISMATCH");
  });
  it("rejects amounts sent as numbers", async () => {
    await as(alice).post(`/groups/${groupId}/expenses`, expenseBody({ amount: 90 })).expect(400);
  });
  it("lets members edit only their own expenses; admins edit any", async () => {
    const e = await addExpense();
    await as(bob).patch(`/expenses/${e.id}`, expenseBody()).expect(403);
    await as(bob).del(`/expenses/${e.id}`).expect(403);
    await as(alice).patch(`/groups/${groupId}/members/${m.bob}`, { role: "ADMIN" }).expect(200);
    await as(bob).patch(`/expenses/${e.id}`, expenseBody({ title: "Fixed" })).expect(200);
  });
  it("keeps an audit trail through edit and delete", async () => {
    const e = await addExpense();
    await as(alice).patch(`/expenses/${e.id}`, expenseBody({ amount: "60", payers: [{ memberId: m.alice, amount: "60" }] })).expect(200);
    const history = await as(alice).get(`/expenses/${e.id}/history`).expect(200);
    expect(history.body.data.map((h: any) => h.action)).toEqual(["EXPENSE_UPDATED", "EXPENSE_CREATED"]);
    expect(history.body.data[0].before.amount).toBe("90");
    expect(history.body.data[0].after.amount).toBe("60");
    expect(await nets()).toMatchObject({ [m.alice]: "40" });
    await as(alice).del(`/expenses/${e.id}`).expect(200);
    expect(await nets()).toEqual({ [m.alice]: "0", [m.bob]: "0", [m.carol]: "0" });
    expect(await prisma.activityLog.count({ where: { entityId: e.id, action: "EXPENSE_DELETED" } })).toBe(1);
  });
  it("will not strand a balance on someone who has left", async () => {
    const e = await addExpense();
    for (const [p, id] of [[bob, m.bob], [carol, m.carol]] as const) {
      const s = (await settle(p, id, m.alice, "30", true).expect(200)).body.data;
      await as(alice).post(`/settlements/${s.id}/confirm`).expect(200);
    }
    await as(bob).post(`/groups/${groupId}/leave`).expect(200);
    const del = await as(alice).del(`/expenses/${e.id}`).expect(422);
    expect(del.body.error.code).toBe("FORMER_MEMBER_BALANCE");
    await as(alice).patch(`/expenses/${e.id}`, expenseBody({ split: { method: "EQUAL", memberIds: [m.alice, m.carol] } })).expect(422);
    // Rolled back completely, and harmless edits still work.
    await as(alice).patch(`/expenses/${e.id}`, expenseBody({ title: "Renamed" })).expect(200);
    expect(await nets()).toEqual({ [m.alice]: "0", [m.bob]: "0", [m.carol]: "0" });
  });
  it("paginates and filters", async () => {
    for (let i = 1; i <= 3; i++) await addExpense({ title: `E${i}`, expenseDate: `2026-12-0${i}` });
    const p1 = await as(alice).get(`/groups/${groupId}/expenses?limit=2`).expect(200);
    const p2 = await as(alice).get(`/groups/${groupId}/expenses?limit=2&cursor=${p1.body.meta.nextCursor}`).expect(200);
    expect([...p1.body.data, ...p2.body.data].map((e: any) => e.title)).toEqual(["E3", "E2", "E1"]);
    expect((await as(alice).get(`/groups/${groupId}/expenses?from=2026-12-02&to=2026-12-02`)).body.data).toHaveLength(1);
  });
});

describe("currency conversion", () => {
  const khr = () => ({ amount: "400000", currency: "KHR", payers: [{ memberId: m.alice, amount: "400000" }] });
  it("uses a manual rate", async () => {
    const e = await addExpense({ ...khr(), exchangeRate: "0.00025" });
    expect(e).toMatchObject({ baseAmount: "100", rateSource: "MANUAL", exchangeRate: "0.00025" });
  });
  it("asks for a manual rate when no provider is available", async () => {
    const res = await as(alice).post(`/groups/${groupId}/expenses`, expenseBody(khr())).expect(422);
    expect(res.body.error.code).toBe("RATE_UNAVAILABLE");
  });
  it("freezes the provider rate on the expense, even when the market moves", async () => {
    let rate = "0.000244";
    setRateProvider({ name: "fake", fetchRate: async () => new Decimal(rate) });
    const e = await addExpense(khr());
    expect(e).toMatchObject({ baseAmount: "97.6", rateSource: "PROVIDER" });
    rate = "0.0003";
    await prisma.exchangeRate.deleteMany();
    const edited = await as(alice).patch(`/expenses/${e.id}`, expenseBody({ ...khr(), title: "Renamed" })).expect(200);
    expect(edited.body.data).toMatchObject({ baseAmount: "97.6", exchangeRate: "0.000244", rateSource: "PROVIDER" });
  });
});

describe("settlements", () => {
  beforeEach(() => addExpense());

  it("changes balances only after the recipient confirms", async () => {
    const s = (await settle(bob, m.bob, m.alice, "30").expect(200)).body.data;
    expect(s.status).toBe("PENDING");
    expect((await as(bob).post(`/settlements/${s.id}/mark-paid`).expect(200)).body.data.status).toBe("AWAITING_CONFIRMATION");
    expect((await nets())[m.bob]).toBe("-30");
    await as(bob).post(`/settlements/${s.id}/confirm`).expect(403);
    await as(carol).post(`/settlements/${s.id}/confirm`).expect(403);
    expect((await as(alice).post(`/settlements/${s.id}/confirm`).expect(200)).body.data.status).toBe("CONFIRMED");
    expect((await nets())[m.bob]).toBe("0");
  });
  it("can be rejected by the recipient", async () => {
    const s = (await settle(bob, m.bob, m.alice, "30", true).expect(200)).body.data;
    expect((await as(alice).post(`/settlements/${s.id}/reject`).expect(200)).body.data.status).toBe("REJECTED");
    expect((await nets())[m.bob]).toBe("-30");
    await as(alice).post(`/settlements/${s.id}/confirm`).expect(409);
  });
  it("can be cancelled by its creator, and then not confirmed", async () => {
    const s = (await settle(bob, m.bob, m.alice, "30").expect(200)).body.data;
    await as(alice).post(`/settlements/${s.id}/cancel`).expect(403);
    await as(bob).post(`/settlements/${s.id}/cancel`).expect(200);
    await as(alice).post(`/settlements/${s.id}/confirm`).expect(409);
  });
  it("recipient-created records stay pending until confirmed", async () => {
    const s = (await settle(alice, m.bob, m.alice, "30").expect(200)).body.data;
    expect(s.status).toBe("PENDING");
    expect(s.actions).toContain("confirm");
    await settle(alice, m.bob, m.alice, "30", true).expect(403);
  });
  it("cannot be recorded between two other people, or above the debt", async () => {
    await settle(carol, m.bob, m.alice, "30").expect(403);
    expect((await settle(bob, m.bob, m.alice, "30.01").expect(422)).body.error.code).toBe("EXCEEDS_DEBT");
  });
  it("blocks leaving while a repayment is open", async () => {
    await settle(bob, m.bob, m.alice, "30").expect(200);
    const list = (await as(alice).get(`/groups/${groupId}/expenses`)).body.data;
    await as(alice).del(`/expenses/${list[0].id}`).expect(200);
    expect((await as(bob).post(`/groups/${groupId}/leave`).expect(422)).body.error.code).toBe("OPEN_SETTLEMENTS");
  });
  it("does not double-count when two confirmations race", async () => {
    const a = (await settle(bob, m.bob, m.alice, "30", true).expect(200)).body.data;
    const b = (await settle(bob, m.bob, m.alice, "30", true).expect(200)).body.data;
    const results = await Promise.all([a, b].map((s) => as(alice).post(`/settlements/${s.id}/confirm`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    expect((await nets())[m.bob]).toBe("0");
  });
  it("applies a confirmation once when the same request is sent twice at once", async () => {
    const s = (await settle(bob, m.bob, m.alice, "10", true).expect(200)).body.data;
    const results = await Promise.all([1, 2].map(() => as(alice).post(`/settlements/${s.id}/confirm`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await nets())[m.bob]).toBe("-20");
  });
});

describe("dashboard, activity and analytics", () => {
  it("summarises what I owe and am owed", async () => {
    await addExpense();
    const a = (await as(alice).get("/balances/me").expect(200)).body.data;
    expect(a.totals).toEqual([{ currency: "USD", net: "60", owe: "0", owed: "60" }]);
    expect(a.suggestions).toHaveLength(2);
    const b = (await as(bob).get("/balances/me").expect(200)).body.data;
    expect(b.totals).toEqual([{ currency: "USD", net: "-30", owe: "30", owed: "0" }]);
  });
  it("merges expenses and repayments, newest first, across pages", async () => {
    await addExpense();
    await settle(bob, m.bob, m.alice, "5").expect(200);
    await addExpense({ title: "Taxi", category: "TRANSPORTATION" });
    const p1 = await as(alice).get("/analytics/activity?limit=2").expect(200);
    const p2 = await as(alice).get(`/analytics/activity?limit=2&cursor=${encodeURIComponent(p1.body.meta.nextCursor)}`).expect(200);
    expect([...p1.body.data, ...p2.body.data].map((x: any) => x.type)).toEqual(["expense", "settlement", "expense"]);
    expect((await as(alice).get("/analytics/activity?type=settlement")).body.data).toHaveLength(1);
    expect((await as(alice).get("/analytics/activity?category=TRANSPORTATION")).body.data).toHaveLength(1);
  });
  it("aggregates spending by category, member and month", async () => {
    await addExpense();
    await addExpense({ category: "TRANSPORTATION", expenseDate: "2026-11-02", amount: "10", payers: [{ memberId: m.bob, amount: "10" }], split: { method: "EQUAL", memberIds: [m.bob] } });
    const res = (await as(alice).get(`/analytics/groups/${groupId}`).expect(200)).body.data;
    expect(res.total).toBe("100");
    expect(res.byCategory).toEqual([{ category: "FOOD_DRINKS", amount: "90" }, { category: "TRANSPORTATION", amount: "10" }]);
    expect(res.byMonth).toEqual([{ month: "2026-11", amount: "10" }, { month: "2026-12", amount: "90" }]);
    expect(res.byMember.find((x: any) => x.memberId === m.bob)).toMatchObject({ paid: "10", share: "40" });
  });
});

describe("uploads", () => {
  it("re-encodes a real image and serves it to members only", async () => {
    const e = await addExpense();
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } }).png().toBuffer();
    await as(alice).upload(`/expenses/${e.id}/receipt`, png, "receipt.png").expect(200);
    const res = await as(bob).get(`/expenses/${e.id}/receipt`).expect(200);
    expect(res.headers["content-type"]).toBe("image/webp");
    await as(mallory).get(`/expenses/${e.id}/receipt`).expect(404);
  });
  it("rejects a non-image with an image extension, and SVG", async () => {
    const e = await addExpense();
    await as(alice).upload(`/expenses/${e.id}/receipt`, Buffer.from("<script>alert(1)</script>"), "x.png").expect(400);
    await as(alice).upload(`/expenses/${e.id}/receipt`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>'), "x.svg").expect(400);
  });
  it("rejects files over 5 MB", async () => {
    const e = await addExpense();
    await as(alice).upload(`/expenses/${e.id}/receipt`, Buffer.alloc(5 * 1024 * 1024 + 1), "big.png").expect(400);
  });
  it("lets admins set a group cover and members see it", async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "blue" } }).png().toBuffer();
    await as(bob).upload(`/groups/${groupId}/cover`, png, "c.png").expect(403);
    await as(alice).upload(`/groups/${groupId}/cover`, png, "c.png").expect(200);
    await as(bob).get(`/groups/${groupId}/cover`).expect(200);
  });
});

describe("notifications", () => {
  it("queues messages for other members, honouring opt-outs, and delivers them", async () => {
    await prisma.notification.deleteMany();
    await as(carol).patch("/notifications/preferences", { EXPENSE_CREATED: false }).expect(200);
    await addExpense();
    const queued = await prisma.notification.findMany();
    expect(queued.map((n) => n.userId)).toEqual([bob.id]);
    expect(queued[0]!.text).toContain("Alice added “Dinner”");
    const sent: string[] = [];
    await deliverDue(async (_chat, text) => (sent.push(text), { status: 200 }));
    expect(sent).toHaveLength(1);
    expect((await prisma.notification.findFirstOrThrow()).status).toBe("SENT");
  });
  it("gives up on 403 and retries later on 500", async () => {
    await prisma.notification.deleteMany();
    await addExpense();
    const codes = [403, 500];
    await deliverDue(async () => ({ status: codes.shift()! }));
    const rows = await prisma.notification.findMany();
    expect(rows.map((n) => n.status).sort()).toEqual(["FAILED", "QUEUED"]);
    expect(rows.find((n) => n.status === "QUEUED")!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe("realtime", () => {
  it("notifies members and not outsiders", async () => {
    const server = createServer(app);
    const io = attachRealtime(server, config);
    await new Promise<void>((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const open = (p: Person) =>
      new Promise<{ events: any[]; close: () => void }>((resolve, reject) => {
        const socket = connect(url, { path: "/api/socket.io", addTrailingSlash: false, auth: { token: p.token }, transports: ["websocket"] });
        const events: any[] = [];
        socket.on("group:changed", (e) => events.push(e));
        socket.once("connect", () => resolve({ events, close: () => socket.close() }));
        socket.once("connect_error", reject);
      });
    const [member, outsider] = await Promise.all([open(bob), open(mallory)]);
    try {
      await new Promise((r) => setTimeout(r, 100));
      await addExpense();
      await new Promise((r) => setTimeout(r, 500));
      expect(member.events).toEqual([{ groupId }]);
      expect(outsider.events).toEqual([]);
    } finally {
      member.close();
      outsider.close();
      await io.close();
    }
  });
});

describe("rate limiting", () => {
  it("returns 429 in the standard envelope once a user exceeds the limit", async () => {
    const limited = createApp({ ...config, RATE_LIMIT_PER_MINUTE: 3 });
    const call = () => request(limited).get("/api/v1/users/me").set("Authorization", `Bearer ${alice.token}`);
    for (let i = 0; i < 3; i++) await call().expect(200);
    expect((await call().expect(429)).body.error.code).toBe("RATE_LIMITED");
  });
});
