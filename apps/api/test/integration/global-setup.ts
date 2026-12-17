import { execSync } from "node:child_process";

export default function setup() {
  const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://splitzy:splitzy@localhost:54329/splitzy_test";
  if (!new URL(DATABASE_URL).pathname.endsWith("_test")) throw new Error("Refusing to reset a database whose name does not end in _test");
  // Creates the database if needed and applies all migrations. Tests truncate between files.
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL }, stdio: "pipe" });
}
