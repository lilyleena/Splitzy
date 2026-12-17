# Telegram integration

Reference: https://core.telegram.org/bots/webapps

## Authentication flow

1. The Mini App loads `telegram-web-app.js` and reads the raw `Telegram.WebApp.initData` string.
2. It posts that string, untouched, to `POST /api/v1/auth/telegram`. `initDataUnsafe` is never used for identity.
3. The API validates:
   - parse as a query string and remove **only** `hash`. The newer `signature` field stays in for this method (it is excluded only in the third-party Ed25519 method);
   - sort the remaining `key=value` pairs by key and join with `\n`;
   - `secret = HMAC_SHA256(key="WebAppData", message=BOT_TOKEN)`;
   - compare `hex(HMAC_SHA256(key=secret, message=dataCheckString))` with `hash` in constant time;
   - reject if `auth_date` is older than `INIT_DATA_MAX_AGE_SECONDS` or more than 60s in the future.
4. The user is upserted from the verified `user` field and a JWT (1 hour) is returned. The client keeps it in memory and re-authenticates on 401.

## Mock authentication

`POST /api/v1/auth/mock` exists only when `ALLOW_MOCK_AUTH=true`. Config validation refuses to start the process if that flag is set together with `NODE_ENV=production`.

## Deep links

Invites are `https://t.me/<bot>/<app>?startapp=inv_<token>` (or `https://t.me/<bot>?startapp=inv_<token>` for a Main Mini App). The token is 32 base64url characters. The app reads `start_param` and shows a join screen; joining is an explicit tap.

## Native UI

- `BackButton` on every non-tab screen.
- `MainButton` for the primary action of create/edit forms. Outside Telegram an in-page button is rendered instead.
- `colorScheme` drives the theme when the user preference is "system".
- Safe-area and content-safe-area insets are exposed as CSS variables.

## Platform limitations

- A bot can message only users who started it or granted write access. The app calls `requestWriteAccess()`; delivery is best-effort and a 403 marks the notification failed without retry.
- `photo_url` may be absent because of privacy settings. Avatars fall back to initials.
- Methods are version-gated. Every call goes through `apps/web/src/lib/telegram.ts`, which checks availability and falls back.
- There is no way to drive a real Telegram client from Playwright. E2E runs on mock auth; release needs a manual pass on iOS, Android and Desktop.
