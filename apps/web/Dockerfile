FROM node:24-bookworm-slim AS build
RUN npm i -g pnpm@12.15.0
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @splitzy/web...
COPY packages/shared packages/shared
COPY apps/web apps/web
# Where /api is proxied to. Baked in at build time; needed on hosts without Caddy, such as Render.
ARG API_PROXY_TARGET
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @splitzy/web build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
