import { defineConfig, devices } from "@playwright/test";

const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgresql://splitzy:splitzy@localhost:54329/splitzy_e2e";

export default defineConfig({
  testDir: "tests",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: { baseURL: "http://localhost:3100", ...devices["Pixel 7"] },
  webServer: [
    {
      command: "npx prisma migrate deploy && npx tsx src/index.ts",
      cwd: "../apps/api",
      url: "http://localhost:4100/api/v1/health",
      env: {
        NODE_ENV: "test",
        PORT: "4100",
        DATABASE_URL,
        JWT_SECRET: "e2e-secret-that-is-at-least-32-characters",
        BOT_TOKEN: "123456:E2E_FAKE_TOKEN",
        ALLOW_MOCK_AUTH: "true",
        UPLOAD_DIR: "../../test-results/uploads",
        RATE_PROVIDER: "none",
        RATE_LIMIT_PER_MINUTE: "100000",
      },
    },
    {
      command: "npx next build && npx next start -p 3100",
      cwd: "../apps/web",
      url: "http://localhost:3100",
      timeout: 180_000,
      env: { API_PROXY_TARGET: "http://localhost:4100", NEXT_DIST_DIR: ".next-e2e" },
    },
  ],
});
