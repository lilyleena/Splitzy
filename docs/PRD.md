# Splitzy: product requirements

**Tagline:** Split expenses, not friendships.

A Telegram Mini App for friends, students, roommates and travel groups to record shared expenses, see who owes whom, and track repayments. Splitzy never moves money: it only records what users say happened.

## MVP scope

- **Accounts.** Created on first open from verified Telegram `initData`. Users can override their display name, and set preferred currency, theme and notification preferences.
- **Groups.** Name, description, category, cover image, base currency. Roles: Owner, Admin, Member. Invite by expiring Telegram deep link. Leave, remove members, archive.
- **Expenses.** Title, description, amount, currency, category, date, one or more payers, participants, equal / unequal / percentage split, optional receipt image. Edits and deletes are audited.
- **Balances.** Per member: paid, share, net, owes, is owed. Suggested repayments minimize the number of transfers.
- **Settlements.** Record a repayment, mark it paid, recipient confirms or rejects, creator can cancel. History is kept.
- **Currencies.** USD, KHR, THB, EUR. Rate is frozen on the expense at save time and can be overridden manually.
- **Insight.** Personal dashboard, activity feed with filters, per-group spending analytics.
- **Notifications.** Telegram bot messages for expenses, repayments and membership changes, configurable per user.

## Out of scope

- Payment processing, wallets, bank or KHQR integration.
- Languages other than English.
- Recurring expenses, itemized receipts, OCR.
- Changing a group's base currency after its first expense.

## Product rules

1. A repayment affects balances only after the recipient confirms it.
2. A member with a non-zero balance, or an open repayment, cannot leave or be removed.
3. An archived group is read-only until the owner unarchives it.
4. The owner must transfer ownership before leaving, unless they are the last member.
5. Non-members cannot learn that a group exists.
