import { sql } from "drizzle-orm";
import cors from "@fastify/cors";
import Fastify from "fastify";
import { createDb } from "@aero/db";
import { createAuth, enabledSocialProviders } from "./auth";
import { clientIp, createLimiter, kindOf, limitKey } from "./rate-limit";
import { registerAiRoutes } from "./routes/ai";
import { registerDiagnosisRoutes } from "./routes/diagnosis";
import { registerActionRoutes } from "./routes/actions";
import { registerMcpRoutes } from "./routes/mcp";
import { registerAlertRoutes } from "./routes/alerts";
import { registerBoardRoutes } from "./routes/board";
import { registerCalendarRoutes } from "./routes/calendar";
import { registerGithubRoutes } from "./routes/github";
import { registerMaintenanceRoutes } from "./routes/maintenance";
import { registerOverviewRoutes } from "./routes/overview";
import { registerReportRoutes } from "./routes/report";
import { registerGeneralReportRoutes } from "./routes/report-all";
import { registerCommentRoutes } from "./routes/comments";
import { registerIncidentRoutes } from "./routes/incidents";
import { registerIntegrationRoutes } from "./routes/integrations";
import { registerResourceRoutes } from "./routes/resources";
import { registerUptimeRoutes } from "./routes/uptime";
import { registerMeRoutes } from "./routes/me";
import { registerSiteRoutes } from "./routes/sites";

const db = createDb();
const auth = createAuth(db);
const app = Fastify({ logger: true });

await app.register(cors, {
  origin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
});

app.get("/health", async () => ({ ok: true }));

// Requests per minute and per client (login and account have stricter limits inside Better Auth).
const limiter = createLimiter({ read: Number(process.env.RATE_LIMIT_API_PER_MIN) || 300, write: 60 });
app.addHook("onRequest", async (request, reply) => {
  const url = request.url;
  if (!url.startsWith("/api/") || url.startsWith("/api/auth/")) return;
  const key = limitKey(request.ip, request.headers["x-forwarded-for"], request.headers.cookie);
  // MCP calls are all POSTs but only read (propose_action just saves a suggestion): count them as reads.
  const v = limiter.hit(key, url.startsWith("/api/mcp") ? "read" : kindOf(request.method));
  if (!v.ok) {
    reply.header("retry-after", String(v.retryAfter));
    return reply.status(429).send({ error: "RATE_LIMITED", message: `Muitas requisições seguidas. Tente de novo em ${v.retryAfter} s.` });
  }
});

// Security headers on every API answer: no sniffing, no framing, no referrer, no caching of personal data.
app.addHook("onSend", async (request, reply) => {
  reply.header("x-content-type-options", "nosniff");
  reply.header("x-frame-options", "DENY");
  reply.header("referrer-policy", "no-referrer");
  if (request.url.startsWith("/api/") && !reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
});

// Which sign-in methods are configured, so the login screen only offers what works.
app.get("/api/meta/auth", async () => ({ social: enabledSocialProviders(), passkey: true, twoFactor: true }));

// Better Auth handles everything under /api/auth/* (sign-up, sign-in, sessions, orgs).
app.route({
  method: ["GET", "POST"],
  url: "/api/auth/*",
  async handler(request, reply) {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const headers = new Headers();
    for (const [k, v] of Object.entries(request.headers)) if (v) headers.append(k, String(v));
    // One address only: with the whole chain ("client, caddy") Better Auth can't tell the client and puts
    // everyone in one login limit, so five wrong passwords from a stranger would lock everybody out.
    headers.set("x-forwarded-for", clientIp(request.ip, request.headers["x-forwarded-for"]));
    const res = await auth.handler(
      new Request(url, {
        method: request.method,
        headers,
        body: request.body ? JSON.stringify(request.body) : undefined,
      }),
    );
    reply.status(res.status);
    res.headers.forEach((value, key) => {
      if (key !== "set-cookie") reply.header(key, value);
    });
    const cookies = res.headers.getSetCookie();
    if (cookies.length) reply.header("set-cookie", cookies);
    return reply.send(res.body ? await res.text() : null);
  },
});

registerSiteRoutes(app, db, auth);
registerMeRoutes(app, db, auth);
registerBoardRoutes(app, db, auth);
registerCommentRoutes(app, db, auth);
registerUptimeRoutes(app, db, auth);
registerIntegrationRoutes(app, db, auth);
registerAlertRoutes(app, db, auth);
registerAiRoutes(app, db, auth);
registerDiagnosisRoutes(app, db, auth);
registerActionRoutes(app, db, auth);
registerMcpRoutes(app, db, auth);
registerIncidentRoutes(app, db, auth);
registerResourceRoutes(app, db, auth);
registerCalendarRoutes(app, db, auth);
registerGithubRoutes(app, db, auth);
registerOverviewRoutes(app, db, auth);
registerMaintenanceRoutes(app, db, auth);
registerReportRoutes(app, db, auth);
registerGeneralReportRoutes(app, db, auth);

// Example of a protected route: resolves the session from the cookie.
app.get("/api/me", async (request, reply) => {
  const headers = new Headers();
  for (const [k, v] of Object.entries(request.headers)) if (v) headers.append(k, String(v));
  const session = await auth.api.getSession({ headers });
  if (!session) return reply.status(401).send({ error: "unauthorized" });
  return { user: session.user, activeOrganizationId: session.session.activeOrganizationId };
});

const port = Number(process.env.PORT ?? 4000);
await app.listen({ port, host: "0.0.0.0" });

// Open the database connections now, not on the first visit: with a distant database each new
// connection costs ~2 s (TLS + pooler). Parallel queries make the pool open several at once.
const warm = Math.min(Number(process.env.DB_POOL_MAX) || 10, 5);
const t0 = Date.now();
void Promise.all(Array.from({ length: warm }, () => db.execute(sql`select pg_sleep(0.05)`)))
  .then(() => app.log.info(`banco: ${warm} conexões prontas em ${Date.now() - t0} ms`))
  .catch((e) => app.log.warn(`banco: aquecimento falhou (${(e as Error).message})`));
