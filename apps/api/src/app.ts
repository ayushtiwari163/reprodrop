import { existsSync } from "node:fs";
import path from "node:path";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import { SESSION_COOKIE, checkCsrf, resolveApiToken, resolveSession } from "./auth";
import type { AppContext } from "./context";
import { AppError, unauthorized } from "./lib/errors";
import { authRoutes } from "./routes/auth";
import { extensionRoutes } from "./routes/extension";
import { integrationRoutes } from "./routes/integrations";
import { organizationRoutes } from "./routes/organizations";
import { publicRoutes } from "./routes/public";
import { reportRoutes } from "./routes/reports";

/** Keeps share tokens, signatures and OAuth codes out of request logs. */
export function redactUrlForLogs(url: string): string {
  const [pathname = "", query] = url.split("?");
  const safePath = pathname.replace(/\/share\/[^/]+/, "/share/[token]");
  if (!query) return safePath;
  const names = query
    .split("&")
    .map((pair) => pair.split("=")[0])
    .filter(Boolean)
    .map((name) => `${name}=…`);
  return `${safePath}?${names.join("&")}`;
}

function extensionOriginAllowed(origin: string | undefined, allowed: string): boolean {
  if (!origin) return true; // non-browser clients (curl, tests)
  return allowed
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .some((pattern) =>
      pattern.endsWith("*") ? origin.startsWith(pattern.slice(0, -1)) : origin === pattern,
    );
}

export interface BuildAppOptions {
  logger?: FastifyServerOptions["logger"];
}

export async function buildApp(
  ctx: AppContext,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: ctx.config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });
  app.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.fields ? { fields: error.fields } : {}),
        },
      });
    }
    const status = error.statusCode ?? 500;
    if (status === 429) {
      return reply.status(429).send({
        error: {
          code: "rate_limited",
          message: "Too many requests. Wait a minute and try again.",
        },
      });
    }
    if (
      status === 413 ||
      error.code === "FST_ERR_CTP_BODY_TOO_LARGE" ||
      error.code === "FST_REQ_FILE_TOO_LARGE"
    ) {
      return reply
        .status(413)
        .send({ error: { code: "payload_too_large", message: "That upload is too large." } });
    }
    if (error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      return reply
        .status(415)
        .send({ error: { code: "unsupported_media_type", message: "Unsupported content type." } });
    }
    if (status < 500) {
      return reply
        .status(status)
        .send({ error: { code: error.code ?? "bad_request", message: error.message } });
    }
    request.log.error({ err: error }, "Unhandled error");
    return reply.status(500).send({
      error: {
        code: "internal_error",
        message: "Something went wrong on the server. Check the server logs for details.",
      },
    });
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: ctx.config.secureCookies ? undefined : false,
  });
  await app.register(rateLimit, {
    global: true,
    max: ctx.config.RATE_LIMIT_MAX,
    timeWindow: "1 minute",
    keyGenerator: (request) => request.ip,
  });

  app.decorateRequest("auth", null);

  // Public endpoints: health, share links, signed attachment URLs.
  await app.register(async (scope) => publicRoutes(scope, ctx), { prefix: "/api" });

  // Dashboard API: session cookie + CSRF token.
  await app.register(
    async (scope) => {
      scope.addHook("onRequest", async (request) => {
        const token = request.cookies[SESSION_COOKIE];
        request.auth = token ? await resolveSession(ctx.db, token) : null;
      });
      scope.addHook("preHandler", async (request) => checkCsrf(request, ctx.config));
      await authRoutes(scope, ctx);
      await organizationRoutes(scope, ctx);
      await reportRoutes(scope, ctx);
      await integrationRoutes(scope, ctx);
    },
    { prefix: "/api" },
  );

  // Extension API: bearer tokens only, CORS for extension origins, multipart uploads.
  await app.register(
    async (scope) => {
      await scope.register(cors, {
        origin: (origin, cb) =>
          cb(null, extensionOriginAllowed(origin, ctx.config.EXTENSION_ALLOWED_ORIGINS)),
        methods: ["GET", "POST", "OPTIONS"],
        allowedHeaders: ["Authorization", "Content-Type"],
        credentials: false,
        maxAge: 600,
      });
      await scope.register(multipart, {
        limits: {
          fileSize: ctx.config.MAX_UPLOAD_BYTES,
          files: 1,
          fields: 5,
          fieldSize: 1024,
          parts: 6,
        },
      });
      scope.addHook("onRequest", async (request) => {
        if (request.method === "OPTIONS") return;
        const header = request.headers.authorization;
        const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
        request.auth = token ? await resolveApiToken(ctx.db, token) : null;
        if (!request.auth) {
          throw unauthorized(
            token
              ? "This API token is invalid, expired or revoked. Create a new one in Settings → API tokens."
              : "Add an API token in the extension settings.",
          );
        }
      });
      await extensionRoutes(scope, ctx);
    },
    { prefix: "/api/v1" },
  );

  // The dashboard (static build). In development Vite serves it instead.
  const webDist = path.resolve(ctx.config.WEB_DIST_DIR ?? path.join(process.cwd(), "../web/dist"));
  const hasWeb = existsSync(path.join(webDist, "index.html"));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: true,
      index: false,
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        // Vite fingerprints everything under /assets, so it can be cached forever.
        reply.header(
          "Cache-Control",
          filePath.includes(`${path.sep}assets${path.sep}`)
            ? "public, max-age=31536000, immutable"
            : "public, max-age=3600",
        );
      },
    });
    // The SPA entry point. Directory paths would otherwise be refused by the static handler.
    const sendIndex = (_request: FastifyRequest, reply: FastifyReply) =>
      reply.header("Cache-Control", "no-cache").sendFile("index.html");
    app.get("/", sendIndex);
    app.get("/index.html", sendIndex);
  }
  app.setNotFoundHandler((request, reply) => {
    if (hasWeb && request.method === "GET" && !request.url.startsWith("/api/")) {
      return reply.header("Cache-Control", "no-cache").sendFile("index.html");
    }
    return reply.status(404).send({ error: { code: "not_found", message: "Not found." } });
  });

  return app;
}
