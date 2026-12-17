# API

Base path `/api/v1`. All routes except `/auth/*` and `/health` need `Authorization: Bearer <jwt>`. Interactive docs: `/api/v1/docs`.

## Conventions

- Success: `{ "data": ..., "meta": { "nextCursor": "..." } }` (`meta` only on paginated lists).
- Failure: `{ "error": { "code": "STRING_CODE", "message": "...", "details": ... } }`.
- 400 validation, 401 unauthenticated, 403 insufficient role, 404 missing **or not a member**, 409 state conflict, 422 business rule, 429 rate limited.
- Money and rates are decimal strings. Dates are `YYYY-MM-DD`; timestamps are ISO 8601.
- Lists take `cursor` and `limit` (max 100).

## Endpoints

### auth
- `POST /auth/telegram` `{ initData }` → `{ token, user }`
- `POST /auth/mock` `{ telegramId, firstName, username? }` (development only)

### users
- `GET /users/me`, `PATCH /users/me` `{ displayName?, preferredCurrency?, theme? }`

### groups
- `GET /groups?search&category&archived`, `POST /groups`
- `GET /groups/:id`, `PATCH /groups/:id`
- `POST /groups/:id/archive`, `POST /groups/:id/unarchive` (owner)
- `PUT | GET | DELETE /groups/:id/cover`
- `PATCH /groups/:id/members/:memberId` `{ role }` (owner; `OWNER` transfers ownership)
- `DELETE /groups/:id/members/:memberId`, `POST /groups/:id/leave`

### invitations
- `POST /groups/:id/invitations` (owner, admin) → `{ url, token, expiresAt }`
- `DELETE /groups/:id/invitations` revokes all live links (owner, admin)
- `POST /invitations/preview` `{ token }`, `POST /invitations/accept` `{ token }`

### expenses
- `GET /groups/:id/expenses`, `POST /groups/:id/expenses`
- `GET | PATCH | DELETE /expenses/:id` (PATCH takes the full expense body)
- `GET /expenses/:id/history`
- `PUT | GET | DELETE /expenses/:id/receipt`

### balances
- `GET /balances/me` dashboard totals per currency, suggested repayments, pending confirmations
- `GET /groups/:id/balances` per-member figures and the settlement plan

### settlements
- `GET /groups/:id/settlements`, `POST /groups/:id/settlements` `{ fromMemberId, toMemberId, amount, note?, markPaid? }`
- `POST /settlements/:id/mark-paid | confirm | reject | cancel`

### currencies
- `GET /currencies`, `GET /currencies/rate?from=USD&to=KHR`

### analytics
- `GET /analytics/activity?type&groupId&category&from&to&cursor` expenses and repayments, merged
- `GET /analytics/groups/:id` totals, by category, by member, by month

### notifications
- `GET /notifications/preferences`, `PATCH /notifications/preferences`
