# Database

PostgreSQL 17, Prisma. The source of truth is `apps/api/prisma/schema.prisma`.

## ERD

```mermaid
erDiagram
  User {
    uuid id PK
    bigint telegramId UK
    string username
    string firstName
    string lastName
    string photoUrl
    string displayName
    string preferredCurrency FK
    enum theme
    json notificationPrefs
  }
  Group {
    uuid id PK
    string name
    string description
    enum category
    string baseCurrency FK
    string coverKey
    datetime archivedAt
  }
  GroupMember {
    uuid id PK
    uuid groupId FK
    uuid userId FK
    enum role
    datetime joinedAt
    datetime leftAt
  }
  GroupInvitation {
    uuid id PK
    uuid groupId FK
    uuid createdById FK
    string tokenHash UK
    datetime expiresAt
    datetime revokedAt
  }
  Expense {
    uuid id PK
    uuid groupId FK
    uuid createdById FK
    string title
    string description
    enum category
    enum splitMethod
    date expenseDate
    decimal amount
    string currency FK
    decimal exchangeRate
    enum rateSource
    decimal baseAmount
    string receiptKey
    datetime deletedAt
  }
  ExpensePayer {
    uuid id PK
    uuid expenseId FK
    uuid memberId FK
    decimal amount
    decimal baseAmount
  }
  ExpenseSplit {
    uuid id PK
    uuid expenseId FK
    uuid memberId FK
    decimal amount
    decimal baseAmount
    decimal percentage
  }
  Settlement {
    uuid id PK
    uuid groupId FK
    uuid fromMemberId FK
    uuid toMemberId FK
    uuid createdById FK
    decimal amount
    string currency FK
    enum status
    string note
    datetime confirmedAt
  }
  Currency {
    string code PK
    string name
    string symbol
    int decimals
  }
  ExchangeRate {
    uuid id PK
    string fromCode FK
    string toCode FK
    decimal rate
    string source
    date rateDate
  }
  Notification {
    uuid id PK
    uuid userId FK
    enum type
    string text
    enum status
    int attempts
    datetime nextAttemptAt
  }
  ActivityLog {
    uuid id PK
    uuid groupId FK
    uuid actorId FK
    enum action
    uuid entityId
    json before
    json after
  }

  User ||--o{ GroupMember : joins
  Group ||--o{ GroupMember : has
  Group ||--o{ GroupInvitation : issues
  User ||--o{ GroupInvitation : creates
  Group ||--o{ Expense : contains
  User ||--o{ Expense : creates
  Expense ||--|{ ExpensePayer : "paid by"
  Expense ||--|{ ExpenseSplit : "owed by"
  GroupMember ||--o{ ExpensePayer : pays
  GroupMember ||--o{ ExpenseSplit : owes
  Group ||--o{ Settlement : contains
  GroupMember ||--o{ Settlement : sends
  GroupMember ||--o{ Settlement : receives
  User ||--o{ Settlement : creates
  Currency ||--o{ User : "preferred by"
  Currency ||--o{ Group : "base of"
  Currency ||--o{ Expense : "original of"
  Currency ||--o{ Settlement : "denominates"
  Currency ||--o{ ExchangeRate : quoted
  User ||--o{ Notification : receives
  Group ||--o{ ActivityLog : records
  User ||--o{ ActivityLog : performs
```

All tables also carry `createdAt`; mutable tables carry `updatedAt`.

## Rules

- Money: `NUMERIC(19,4)`. Rates: `NUMERIC(20,10)`. Never `float`.
- Unique: `User.telegramId`, `(GroupMember.groupId, userId)`, `(ExpensePayer.expenseId, memberId)`, `(ExpenseSplit.expenseId, memberId)`, `(ExchangeRate.fromCode, toCode, rateDate, source)`.
- Deletion: expenses are soft-deleted (`deletedAt`); members are soft-removed (`leftAt`) and reactivated on rejoin; groups are archived, never deleted.
- Cascades: only payer and split rows cascade from their expense. Every other financial foreign key is `RESTRICT`.
- Settlements are always denominated in the group's base currency.
- `ActivityLog` is append-only and holds before/after snapshots of financial records.
