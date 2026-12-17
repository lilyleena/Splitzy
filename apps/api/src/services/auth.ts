import { SignJWT, jwtVerify } from "jose";
import type { UserDto } from "@splitzy/shared";
import type { Config } from "../config";
import { prisma } from "../db";
import { AppError } from "../errors";
import { InitDataError, verifyInitData, type TelegramUser } from "../infra/init-data";
import { toUserDto } from "./access";

const key = (config: Config) => new TextEncoder().encode(config.JWT_SECRET);

export async function verifyToken(config: Config, token: string): Promise<string> {
  const { payload } = await jwtVerify(token, key(config), { algorithms: ["HS256"], requiredClaims: ["sub", "exp"] });
  return payload.sub!;
}

async function session(config: Config, tg: TelegramUser): Promise<{ token: string; user: UserDto }> {
  const profile = {
    firstName: tg.first_name,
    lastName: tg.last_name ?? null,
    username: tg.username ?? null,
    photoUrl: tg.photo_url ?? null,
  };
  const user = await prisma.user.upsert({
    where: { telegramId: BigInt(tg.id) },
    create: { telegramId: BigInt(tg.id), ...profile },
    update: profile,
  });
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key(config));
  return { token, user: toUserDto(user) };
}

export function loginWithTelegram(config: Config, initData: string) {
  let tg: TelegramUser;
  try {
    tg = verifyInitData(initData, config.BOT_TOKEN, config.INIT_DATA_MAX_AGE_SECONDS);
  } catch (e) {
    if (e instanceof InitDataError) {
      // Only the reason is logged. initData itself is a credential.
      console.warn(`Telegram login rejected: ${e.message}`);
      throw new AppError(401, "INVALID_INIT_DATA", "Telegram authentication failed");
    }
    throw e;
  }
  console.log("Telegram login: initData verified");
  return session(config, tg);
}

export function loginWithMock(config: Config, input: { telegramId: number; firstName: string; username?: string }) {
  return session(config, { id: input.telegramId, first_name: input.firstName, username: input.username });
}
