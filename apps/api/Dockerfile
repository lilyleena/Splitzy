FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* && npm i -g pnpm@12.15.0
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @splitzy/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
WORKDIR /app/apps/api
RUN pnpm run build && mkdir /data && chown node /data
ENV NODE_ENV=production UPLOAD_DIR=/data
USER node
EXPOSE 4000
# Apply pending migrations (a no-op when there are none), then start the API.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/index.js"]
