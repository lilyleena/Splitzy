# Splitzy

**Split expenses, not friendships.** A Telegram Mini App for tracking shared expenses, balances and repayments. It records money; it never moves it.

## Run it locally

You need Node 24, pnpm 12 and Docker.

```sh
pnpm install
docker compose up -d db
cp apps/api/.env.example apps/api/.env
pnpm db:migrate
pnpm db:seed      # optional: sample groups and expenses
pnpm dev
```

Open http://localhost:3000. Outside Telegram you get a development login. With seed data, use Test Telegram ID `1001` (Sokha), `1002` (Dara), `1003` (Mealea) or `1004` (Vibol). Use different browser tabs to be different people.

API docs: http://localhost:4000/api/v1/docs

## Checks

```sh
pnpm typecheck
pnpm test               # unit
pnpm test:integration   # needs the database
pnpm --filter @splitzy/e2e exec playwright install chromium   # once
pnpm test:e2e           # needs the database
```

## Documentation

- [Product requirements](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database and ERD](docs/DATABASE.md)
- [API](docs/API.md)
- [Financial logic](docs/FINANCIAL-LOGIC.md)
- [Telegram integration](docs/TELEGRAM-INTEGRATION.md)
- [Testing](docs/TESTING.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Roadmap](docs/DEVELOPMENT-ROADMAP.md)
