# Splitzy

Telegram Mini App for splitting group expenses. pnpm workspace: `apps/api` (Express + Prisma + Socket.IO), `apps/web` (Next.js App Router), `packages/shared` (Zod schemas, DTO types, split math), `e2e` (Playwright).

## Commands

- `docker compose up -d db` then `pnpm dev`
- `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`
- `pnpm db:migrate`, `pnpm db:seed` (seed wipes the local dev database)
- On Windows, stop `pnpm dev` before `prisma generate` or the API build: the running server locks Prisma's query engine.

## Invariants

- Never use JS floating point for money. Use `Decimal` from `@splitzy/shared`; amounts are decimal strings over the wire. All division of money goes through `allocate()`.
- Balances are derived from live expenses and `CONFIRMED` settlements. Do not add a stored balance column.
- Writes that affect balances or membership run inside `withGroupLock()`. After editing or deleting expenses, call `assertFormerMembersSettled()`.
- Every group-scoped read or write checks active membership. Non-members get 404, not 403.
- Identity comes only from server-verified `initData`. Never trust `initDataUnsafe` for anything but routing.
- `window.Telegram` is accessed only through `apps/web/src/lib/telegram.ts`.
- An expense's saved exchange rate changes only through an explicit edit of that expense.

## Conventions

- New API routes are declared in the route list in `apps/api/src/app.ts`; OpenAPI is generated from it.
- Request schemas and response types live in `packages/shared/src/index.ts`.
- Financial changes come with unit or integration tests.
- Update the relevant file in `docs/` when an architectural decision changes.
