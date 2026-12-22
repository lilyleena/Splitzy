# Architecture

## Layout

```
apps/web         Next.js App Router, Tailwind, shadcn/ui (HeroUI date picker). UI only, talks to the API over HTTP + Socket.IO.
apps/api         Express, Prisma, Socket.IO. Owns auth, authorization and all financial logic.
  src/domain     Pure functions: money, splits, balances, debt simplification. No I/O.
  src/services   Use cases: authorization + transactions + Prisma.
  src/routes     HTTP: validate with Zod, call a service, serialize.
  src/infra      Telegram, storage, exchange rates, realtime, notifications.
  prisma         Schema, migrations, seed.
packages/shared  Zod request schemas, response types, enums, currency metadata. Imported by both apps.
e2e              Playwright tests.
docs             This folder.
```

## Request path

Browser → Next.js (`/api/*` rewrite) → Express router → auth middleware (JWT) → Zod validation → service → Prisma.

Authorization lives in two places: `requireMembership` middleware for routes scoped by `:groupId`, and the same membership check inside services for routes addressed by expense or settlement id.

## Decisions

- **Balances are derived on read** from non-deleted expenses and confirmed settlements. There is no balance column to drift.
- **Writes that affect a group's money lock the group row** (`SELECT ... FOR UPDATE`) inside a transaction. This serializes expense edits, settlement confirmation and member removal per group, which closes the races between them.
- **Money crosses the wire as decimal strings.** The server computes with decimal.js. The client only formats and previews; the server result is authoritative.
- **Realtime messages carry no financial data.** Socket.IO emits `group:changed {groupId}` and the client refetches through the authorized REST API.
- **Notifications use an outbox.** Rows are inserted in the same transaction as the change and delivered by a polling worker in the API process, so a Telegram outage never fails or rolls back a user action.
- **Single API instance for the MVP.** Rate limiting, Socket.IO rooms and the outbox worker are in-process. Scaling out needs Redis for the first two and `SKIP LOCKED` claiming for the third.
