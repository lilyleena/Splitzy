# Testing

```sh
pnpm typecheck          # all packages
pnpm test               # unit tests (no database needed)
pnpm test:integration   # Supertest against real Postgres (database splitzy_test, created automatically)
pnpm test:e2e           # Playwright: starts API + web on their own ports against splitzy_e2e
```

Integration and E2E tests need `docker compose up -d db`.

## What is covered where

- **Unit** (`apps/api/test/unit`): allocation and split methods, decimal edge cases, currency conversion, balances, debt simplification including randomized property tests, initData validation, production config guards.
- **Integration** (`apps/api/test/integration`): registration, groups and roles, invitations, expenses and audit trail, settlements including concurrent confirmation, cross-group access attempts, receipts, analytics, notification outbox.
- **E2E** (`e2e`): the main user journey on a phone-sized viewport with two users, plus a horizontal-overflow check on each tab.

## Manual pass before release

Automated tests cannot run inside Telegram. Before release, open the app from the bot on iOS, Android and Desktop and check: login, invite link, MainButton and BackButton, light and dark theme, safe areas, receipt upload from the camera, and a delivered bot notification.
