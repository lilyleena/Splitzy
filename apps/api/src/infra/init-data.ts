import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const userSchema = z.object({
  id: z.number().int().positive(),
  first_name: z.string(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  photo_url: z.url({ protocol: /^https$/ }).optional().catch(undefined),
});
export type TelegramUser = z.infer<typeof userSchema>;

export class InitDataError extends Error {}

const hmac = (key: string | Buffer, message: string) => createHmac("sha256", key).update(message).digest();

/** https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app */
export function verifyInitData(raw: string, botToken: string, maxAgeSeconds: number, now = Date.now()): TelegramUser {
  if (!botToken) throw new InitDataError("Bot token is not configured");
  const params = new URLSearchParams(raw);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) throw new InitDataError("Duplicate fields");

  const hash = params.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) throw new InitDataError("Missing or malformed hash");
  // Only `hash` is excluded. `signature` is part of the string for bot-token validation.
  params.delete("hash");
  const checkString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const expected = hmac(hmac("WebAppData", botToken), checkString);
  if (!timingSafeEqual(expected, Buffer.from(hash, "hex"))) throw new InitDataError("Invalid signature");

  const authDate = Number(params.get("auth_date"));
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isInteger(authDate) || authDate <= 0) throw new InitDataError("Missing auth_date");
  if (nowSeconds - authDate > maxAgeSeconds) throw new InitDataError("initData has expired");
  if (authDate - nowSeconds > 60) throw new InitDataError("auth_date is in the future");

  let json: unknown;
  try {
    json = JSON.parse(params.get("user") ?? "");
  } catch {
    throw new InitDataError("Missing user");
  }
  const user = userSchema.safeParse(json);
  if (!user.success) throw new InitDataError("Malformed user");
  return user.data;
}
