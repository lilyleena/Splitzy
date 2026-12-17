# Deployment

One server with Docker, a domain pointing at it, and ports 80 and 443 open. Caddy obtains the TLS certificate (Telegram requires HTTPS).

## 1. Create the bot

1. In Telegram, open [@BotFather](https://t.me/BotFather), run `/newbot`, and keep the token.
2. Run `/newapp`, choose the bot, set the Web App URL to `https://<your-domain>/`, and pick a short name such as `app`. That short name is `MINI_APP_NAME`. (If you configure Splitzy as the bot's Main Mini App instead, leave `MINI_APP_NAME` empty.)
3. Optional: `/setmenubutton` to open Splitzy from the chat menu.

## 2. Configure

```sh
cp .env.production.example .env.production
```

- `SITE_ADDRESS`: your domain, without a scheme.
- `POSTGRES_PASSWORD`: a long random value using only letters and digits (it is placed in a connection URL).
- `JWT_SECRET`: at least 32 random characters.
- `BOT_TOKEN`, `BOT_USERNAME` (without `@`), `MINI_APP_NAME`.

Do not set `ALLOW_MOCK_AUTH`. The API refuses to start in production if it is `true`.

## 3. Start

```sh
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build --wait
curl https://<your-domain>/api/v1/health
```

The `migrate` service applies pending migrations before the API starts.

## 4. Verify in Telegram

Work through the manual checklist in [TESTING.md](TESTING.md).

## Updates

```sh
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build --wait
```

## Backups

Two volumes hold state: `db-data` (Postgres) and `uploads` (receipts and covers). Back up both.

```sh
docker compose -f docker-compose.prod.yml --env-file .env.production exec db pg_dump -U splitzy splitzy > splitzy.sql
```

## Notes

- Run one `api` instance. Rate limiting, realtime rooms and the notification worker are in-process (see ARCHITECTURE.md).
- If another proxy sits in front of Caddy, revisit `TRUST_PROXY_HOPS` (default 1) so rate limiting sees real client IPs.
- Prisma auto-loads `apps/api/.env` if that file exists. The Docker images exclude it, but if you run the compiled API by hand on a dev machine, set production variables explicitly.
- Exchange rates come from open.er-api.com. Set `RATE_PROVIDER=none` to require manual rates.
