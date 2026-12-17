import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyInitData } from "../../src/infra/init-data";
import { loadConfig } from "../../src/config";

const TOKEN = "123456:TEST_TOKEN";
const NOW = 1_800_000_000_000;
const user = JSON.stringify({ id: 42, first_name: "Sok", username: "sok", photo_url: "https://t.me/i/x.jpg" });

function sign(fields: Record<string, string>, token = TOKEN) {
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  return new URLSearchParams({ ...fields, hash: createHmac("sha256", secret).update(check).digest("hex") }).toString();
}
const base = { auth_date: String(NOW / 1000 - 10), query_id: "AAH", user };
const verify = (raw: string) => verifyInitData(raw, TOKEN, 3600, NOW);

describe("verifyInitData", () => {
  it("accepts correctly signed data", () => {
    expect(verify(sign(base))).toMatchObject({ id: 42, first_name: "Sok" });
  });
  it("includes the signature field in the check string", () => {
    const raw = sign({ ...base, signature: "abc_DEF" });
    expect(verify(raw).id).toBe(42);
    expect(() => verify(raw.replace("abc_DEF", "tampered"))).toThrow(/Invalid signature/);
  });
  it("is independent of parameter order", () => {
    expect(verify(sign(base).split("&").reverse().join("&")).id).toBe(42);
  });
  it("rejects a tampered user", () => {
    expect(() => verify(sign(base).replace("42", "43"))).toThrow(/Invalid signature/);
  });
  it("rejects data signed with another bot's token", () => {
    expect(() => verify(sign(base, "999:OTHER"))).toThrow(/Invalid signature/);
  });
  it("rejects added fields", () => {
    expect(() => verify(sign(base) + "&start_param=evil")).toThrow(/Invalid signature/);
  });
  it("rejects duplicate fields", () => {
    expect(() => verify(sign(base) + "&user=%7B%7D")).toThrow(/Duplicate/);
  });
  it.each(["", "hash=", "hash=zz", "user=x"])("rejects %j", (raw) => {
    expect(() => verify(raw)).toThrow();
  });
  it("rejects expired data", () => {
    expect(() => verify(sign({ ...base, auth_date: String(NOW / 1000 - 3601) }))).toThrow(/expired/);
  });
  it("rejects data from the future", () => {
    expect(() => verify(sign({ ...base, auth_date: String(NOW / 1000 + 120) }))).toThrow(/future/);
  });
  it("rejects signed data without a user", () => {
    expect(() => verify(sign({ auth_date: base.auth_date }))).toThrow(/user/);
  });
  it("refuses to verify without a bot token", () => {
    expect(() => verifyInitData(sign(base, ""), "", 3600, NOW)).toThrow(/not configured/);
  });
});

describe("loadConfig", () => {
  const prod = { NODE_ENV: "production", DATABASE_URL: "postgres://x", JWT_SECRET: "a".repeat(40), BOT_TOKEN: TOKEN };
  it("accepts a valid production config", () => {
    expect(loadConfig(prod).ALLOW_MOCK_AUTH).toBe(false);
  });
  it("refuses mock auth in production", () => {
    expect(() => loadConfig({ ...prod, ALLOW_MOCK_AUTH: "true" })).toThrow(/Mock authentication/);
  });
  it("requires a bot token in production", () => {
    expect(() => loadConfig({ ...prod, BOT_TOKEN: "" })).toThrow(/BOT_TOKEN/);
  });
  it("rejects the example JWT secret in production", () => {
    expect(() => loadConfig({ ...prod, JWT_SECRET: "change-me-to-a-random-string-of-32-or-more-characters" })).toThrow(/JWT_SECRET/);
  });
});
