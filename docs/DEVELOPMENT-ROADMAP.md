# Development roadmap

Each phase ends with its checks passing before the next begins.

- [x] **1. Architecture.** Documents, ERD, API spec, algorithms.
- [x] **2. Foundation.** Workspace, Compose, Prisma migration, Telegram auth, app shell.
- [x] **3. Core.** Users, groups, invitations, expenses, split methods.
- [x] **4. Financial.** Balances, simplification, settlements, currencies.
- [x] **5. Extras.** Analytics, notifications, receipts, activity, realtime.
- [x] **6. QA.** 55 unit, 52 integration, 3 end-to-end tests. Seed data.
- [x] **7. Deployment.** Production builds compile, migrate an empty database and boot; deployment guide written.

## Open before launch

- [ ] Build and boot `docker-compose.prod.yml` end to end (not yet run to completion: the dev machine ran out of disk during image export).
- [ ] Manual pass inside Telegram on iOS, Android and Desktop (see TESTING.md). Needs a real bot and HTTPS URL.
- [ ] Confirm a real bot notification is delivered.

## Later

- Historical exchange rates for backdated expenses (today's rate is suggested; the user can override it).
- Khmer and Thai UI translations.
- S3-compatible storage for receipts.
- Redis for multi-instance API deployments.
