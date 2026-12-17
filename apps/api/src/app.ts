import express, { type ErrorRequestHandler, type Request, type RequestHandler } from "express";
import helmet from "helmet";
import multer from "multer";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import swaggerUi from "swagger-ui-express";
import { z } from "zod";
import * as S from "@splitzy/shared";
import type { Config } from "./config";
import { prisma } from "./db";
import { AppError, notFound } from "./errors";
import { DomainError } from "./domain/money";
import { prefsOf } from "./infra/notifications";
import { getRate } from "./infra/rates";
import { localStorage, sanitizeImage } from "./infra/storage";
import { requireMember, toUserDto } from "./services/access";
import * as auth from "./services/auth";
import * as groups from "./services/groups";
import * as expenses from "./services/expenses";
import * as settlements from "./services/settlements";
import * as reports from "./services/reports";

type Ctx<B, Q> = { userId: string; params: Record<string, string>; body: B; query: Q; req: Request };
type Route = {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  summary: string;
  public?: boolean;
  upload?: boolean;
  body?: z.ZodType;
  query?: z.ZodType;
  handler: (ctx: Ctx<any, any>) => Promise<unknown>;
};

class Page {
  constructor(
    public data: unknown,
    public nextCursor: string | null,
  ) {}
}
const paged = (p: { data: unknown; nextCursor: string | null }) => new Page(p.data, p.nextCursor);

function route<B extends z.ZodType = z.ZodUndefined, Q extends z.ZodType = z.ZodUndefined>(
  r: Omit<Route, "body" | "query" | "handler"> & {
    body?: B;
    query?: Q;
    handler: (ctx: Ctx<z.output<B>, z.output<Q>>) => Promise<unknown>;
  },
): Route {
  return r as Route;
}

function routes(config: Config): Route[] {
  const storage = localStorage(config.UPLOAD_DIR);
  const image = async (req: Request) => {
    if (!req.file) throw new AppError(400, "INVALID_IMAGE", "Choose an image to upload");
    return sanitizeImage(req.file.buffer);
  };
  const id = (p: Record<string, string>, key = "id") => p[key]!;

  const list: Route[] = [
    route({ method: "post", path: "/auth/telegram", public: true, summary: "Exchange verified Telegram initData for a session token", body: S.telegramAuthBody,
      handler: ({ body }) => auth.loginWithTelegram(config, body.initData) }),

    route({ method: "get", path: "/users/me", summary: "Current user",
      handler: async ({ userId }) => toUserDto(await prisma.user.findUniqueOrThrow({ where: { id: userId } })) }),
    route({ method: "patch", path: "/users/me", summary: "Update profile settings", body: S.updateMeBody,
      handler: async ({ userId, body }) => toUserDto(await prisma.user.update({ where: { id: userId }, data: body })) }),

    route({ method: "get", path: "/groups", summary: "List my groups", query: S.listGroupsQuery,
      handler: async ({ userId, query }) => paged(await groups.listGroups(userId, query)) }),
    route({ method: "post", path: "/groups", summary: "Create a group", body: S.createGroupBody,
      handler: ({ userId, body }) => groups.createGroup(userId, body) }),
    route({ method: "get", path: "/groups/:id", summary: "Group details",
      handler: ({ userId, params }) => groups.getGroup(id(params), userId) }),
    route({ method: "patch", path: "/groups/:id", summary: "Edit a group", body: S.updateGroupBody,
      handler: ({ userId, params, body }) => groups.updateGroup(id(params), userId, body) }),
    route({ method: "post", path: "/groups/:id/archive", summary: "Archive a group",
      handler: ({ userId, params }) => groups.setArchived(id(params), userId, true) }),
    route({ method: "post", path: "/groups/:id/unarchive", summary: "Unarchive a group",
      handler: ({ userId, params }) => groups.setArchived(id(params), userId, false) }),
    route({ method: "post", path: "/groups/:id/leave", summary: "Leave a group",
      handler: ({ userId, params }) => groups.leaveGroup(id(params), userId) }),
    route({ method: "patch", path: "/groups/:id/members/:memberId", summary: "Change a member's role", body: S.changeRoleBody,
      handler: ({ userId, params, body }) => groups.changeRole(id(params), id(params, "memberId"), userId, body.role) }),
    route({ method: "delete", path: "/groups/:id/members/:memberId", summary: "Remove a member",
      handler: ({ userId, params }) => groups.removeMember(id(params), id(params, "memberId"), userId) }),
    route({ method: "put", path: "/groups/:id/cover", summary: "Upload the cover image", upload: true,
      handler: async ({ userId, params, req }) => {
        await requireMember(prisma, id(params), userId);
        return groups.setCover(storage, id(params), userId, await image(req));
      } }),
    route({ method: "get", path: "/groups/:id/cover", summary: "Download the cover image",
      handler: ({ userId, params }) => groups.getCover(storage, id(params), userId) }),
    route({ method: "delete", path: "/groups/:id/cover", summary: "Remove the cover image",
      handler: ({ userId, params }) => groups.setCover(storage, id(params), userId, null) }),

    route({ method: "post", path: "/groups/:id/invitations", summary: "Create an invite link",
      handler: ({ userId, params }) => groups.createInvitation(config, id(params), userId) }),
    route({ method: "delete", path: "/groups/:id/invitations", summary: "Revoke all invite links",
      handler: ({ userId, params }) => groups.revokeInvitations(id(params), userId) }),
    route({ method: "post", path: "/invitations/preview", summary: "Inspect an invite link", body: S.invitationTokenBody,
      handler: ({ userId, body }) => groups.previewInvitation(body.token, userId) }),
    route({ method: "post", path: "/invitations/accept", summary: "Join a group by invite link", body: S.invitationTokenBody,
      handler: ({ userId, body }) => groups.acceptInvitation(body.token, userId) }),

    route({ method: "get", path: "/groups/:id/expenses", summary: "List a group's expenses", query: S.listExpensesQuery,
      handler: async ({ userId, params, query }) => paged(await expenses.listExpenses(id(params), userId, query)) }),
    route({ method: "post", path: "/groups/:id/expenses", summary: "Record an expense", body: S.expenseBody,
      handler: ({ userId, params, body }) => expenses.createExpense(id(params), userId, body) }),
    route({ method: "get", path: "/expenses/:id", summary: "Expense details",
      handler: ({ userId, params }) => expenses.getExpense(id(params), userId) }),
    route({ method: "patch", path: "/expenses/:id", summary: "Replace an expense", body: S.expenseBody,
      handler: ({ userId, params, body }) => expenses.updateExpense(id(params), userId, body) }),
    route({ method: "delete", path: "/expenses/:id", summary: "Soft-delete an expense",
      handler: ({ userId, params }) => expenses.deleteExpense(id(params), userId) }),
    route({ method: "get", path: "/expenses/:id/history", summary: "Audit trail of an expense",
      handler: ({ userId, params }) => expenses.expenseHistory(id(params), userId) }),
    route({ method: "put", path: "/expenses/:id/receipt", summary: "Attach a receipt image", upload: true,
      handler: async ({ userId, params, req }) => {
        await expenses.getExpense(id(params), userId);
        return expenses.setReceipt(storage, id(params), userId, await image(req));
      } }),
    route({ method: "get", path: "/expenses/:id/receipt", summary: "Download the receipt image",
      handler: ({ userId, params }) => expenses.getReceipt(storage, id(params), userId) }),
    route({ method: "delete", path: "/expenses/:id/receipt", summary: "Detach the receipt image",
      handler: ({ userId, params }) => expenses.setReceipt(storage, id(params), userId, null) }),

    route({ method: "get", path: "/balances/me", summary: "My balances across groups",
      handler: ({ userId }) => reports.getMyBalances(userId) }),
    route({ method: "get", path: "/groups/:id/balances", summary: "Balances and suggested repayments",
      handler: ({ userId, params }) => reports.getGroupBalances(id(params), userId) }),

    route({ method: "get", path: "/groups/:id/settlements", summary: "List a group's repayments", query: S.listSettlementsQuery,
      handler: async ({ userId, params, query }) => paged(await settlements.listSettlements(id(params), userId, query)) }),
    route({ method: "post", path: "/groups/:id/settlements", summary: "Record a repayment", body: S.createSettlementBody,
      handler: ({ userId, params, body }) => settlements.createSettlement(id(params), userId, body) }),
    ...(["mark-paid", "confirm", "reject", "cancel"] as const).map((action) =>
      route({ method: "post", path: `/settlements/:id/${action}`, summary: `Repayment: ${action}`,
        handler: ({ userId, params }) => settlements.transitionSettlement(id(params), userId, action) }),
    ),

    route({ method: "get", path: "/currencies", summary: "Supported currencies",
      handler: async () => S.CURRENCIES }),
    route({ method: "get", path: "/currencies/rate", summary: "Current exchange rate", query: S.rateQuery,
      handler: async ({ query }) => ({ rate: (await getRate(query.from, query.to)).toFixed() }) }),

    route({ method: "get", path: "/analytics/activity", summary: "Expenses and repayments across my groups", query: S.activityQuery,
      handler: async ({ userId, query }) => paged(await reports.getActivity(userId, query)) }),
    route({ method: "get", path: "/analytics/groups/:id", summary: "Spending analytics for a group",
      handler: ({ userId, params }) => reports.getGroupAnalytics(id(params), userId) }),

    route({ method: "get", path: "/notifications/preferences", summary: "My notification preferences",
      handler: async ({ userId }) => prefsOf((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).notificationPrefs) }),
    route({ method: "patch", path: "/notifications/preferences", summary: "Update notification preferences", body: S.notificationPrefsBody,
      handler: ({ userId, body }) =>
        prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
          const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
          const prefs = { ...prefsOf(user.notificationPrefs), ...body };
          await tx.user.update({ where: { id: userId }, data: { notificationPrefs: prefs } });
          return prefs;
        }) }),
  ];

  if (config.ALLOW_MOCK_AUTH && config.NODE_ENV !== "production") {
    list.push(route({ method: "post", path: "/auth/mock", public: true, summary: "Development-only login", body: S.mockAuthBody,
      handler: ({ body }) => auth.loginWithMock(config, body) }));
  }
  return list;
}

function openApi(list: Route[]) {
  const schema = (s: z.ZodType) => z.toJSONSchema(s, { io: "input", unrepresentable: "any", target: "openapi-3.0" }) as any;
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of list) {
    const path = r.path.replace(/:(\w+)/g, "{$1}");
    const params: unknown[] = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string", format: "uuid" } }));
    if (r.query) {
      const q = schema(r.query);
      for (const [name, s] of Object.entries(q.properties ?? {})) params.push({ name, in: "query", required: false, schema: s });
    }
    (paths[path] ??= {})[r.method] = {
      summary: r.summary,
      tags: [r.path.split("/")[1]],
      parameters: params,
      security: r.public ? [] : [{ bearer: [] }],
      ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: schema(r.body) } } } } : {}),
      ...(r.upload ? { requestBody: { required: true, content: { "multipart/form-data": { schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } } } } } : {}),
      responses: { 200: { description: "Success" }, default: { description: "Error envelope" } },
    };
  }
  return {
    openapi: "3.0.3",
    info: { title: "Splitzy API", version: "1.0.0" },
    servers: [{ url: "/api/v1" }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } } },
    paths,
  };
}

export function createApp(config: Config) {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY_HOPS);
  app.use(helmet());

  const limited: RequestHandler = (_req, _res, next) => next(new AppError(429, "RATE_LIMITED", "Too many requests. Try again in a minute."));
  const ipLimiter = rateLimit({ windowMs: 60_000, limit: config.RATE_LIMIT_PER_MINUTE, handler: limited });
  const userLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.RATE_LIMIT_PER_MINUTE,
    keyGenerator: (req) => (req as any).userId ?? ipKeyGenerator(req.ip ?? ""),
    handler: limited,
  });

  const authenticate: RequestHandler = async (req, _res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    try {
      (req as any).userId = await auth.verifyToken(config, token ?? "");
    } catch {
      return next(new AppError(401, "UNAUTHENTICATED", "Sign in required"));
    }
    const exists = await prisma.user.count({ where: { id: (req as any).userId } });
    next(exists ? undefined : new AppError(401, "UNAUTHENTICATED", "Sign in required"));
  };

  const api = express.Router();
  const json = express.json({ limit: "64kb" });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 } }).single("file");
  const list = routes(config);

  api.get("/health", async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ data: { ok: true } });
  });
  if (config.NODE_ENV !== "production") {
    const doc = openApi(list);
    api.get("/openapi.json", (_req, res) => void res.json(doc));
    api.use("/docs", swaggerUi.serve, swaggerUi.setup(doc));
  }

  for (const r of list) {
    const chain: RequestHandler[] = r.public ? [ipLimiter] : [authenticate, userLimiter];
    chain.push(r.upload ? upload : json);
    api[r.method](r.path, ...chain, async (req, res) => {
      const params = req.params as Record<string, string>;
      for (const value of Object.values(params)) {
        if (!z.uuid().safeParse(value).success) throw notFound();
      }
      const result = await r.handler({
        userId: (req as any).userId,
        params,
        body: r.body ? r.body.parse(req.body ?? {}) : undefined,
        query: r.query ? r.query.parse(req.query) : undefined,
        req,
      });
      res.set("Cache-Control", "no-store");
      if (Buffer.isBuffer(result)) res.type("image/webp").send(result);
      else if (result instanceof Page) res.json({ data: result.data, meta: { nextCursor: result.nextCursor } });
      else res.json({ data: result ?? null });
    });
  }
  api.use((_req, _res, next) => next(notFound("Route")));
  app.use("/api/v1", api);

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const send = (status: number, code: string, message: string, details?: unknown) =>
      void res.status(status).json({ error: { code, message, details } });
    if (err instanceof AppError) return send(err.status, err.code, err.message, err.details);
    if (err instanceof DomainError) return send(422, err.code, err.message);
    if (err instanceof z.ZodError) return send(400, "VALIDATION_ERROR", err.issues[0]?.message ?? "Invalid request", err.issues);
    if (err instanceof multer.MulterError) return send(400, "INVALID_IMAGE", err.code === "LIMIT_FILE_SIZE" ? "Images can be up to 5 MB" : "Invalid upload");
    if (err?.type === "entity.parse.failed") return send(400, "VALIDATION_ERROR", "Malformed JSON");
    if (err?.type === "entity.too.large") return send(413, "PAYLOAD_TOO_LARGE", "Request is too large");
    console.error(err);
    send(500, "INTERNAL_ERROR", "Something went wrong");
  };
  app.use(onError);
  return app;
}
