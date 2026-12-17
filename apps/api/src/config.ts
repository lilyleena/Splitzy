import { z } from "zod";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().default(4000),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    BOT_TOKEN: z.string().default(""),
    BOT_USERNAME: z.string().default("SplitzyDevBot"),
    MINI_APP_NAME: z.string().default(""),
    ALLOW_MOCK_AUTH: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
    INIT_DATA_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(86400),
    UPLOAD_DIR: z.string().default("./uploads"),
    RATE_PROVIDER: z.enum(["open-er-api", "none"]).default("open-er-api"),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;
    const fail = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (env.ALLOW_MOCK_AUTH) fail("ALLOW_MOCK_AUTH", "Mock authentication cannot be enabled in production");
    if (!env.BOT_TOKEN) fail("BOT_TOKEN", "BOT_TOKEN is required in production");
    if (env.JWT_SECRET.startsWith("change-me")) fail("JWT_SECRET", "Replace the example JWT_SECRET");
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Report variable names and reasons only, never values.
    const lines = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}
