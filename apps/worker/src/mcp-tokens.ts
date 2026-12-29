/**
 * aero-mcp tokens (Parte 6d): a push to the owner of each token that expires within EXPIRY_WARN_DAYS, once per
 * token (marked first, so a crash never pushes twice). Runs with the hourly prune job.
 */
import { and, gt, inArray, isNull, lte } from "drizzle-orm";
import { schema, type Db } from "@aero/db";
import { EXPIRY_WARN_DAYS } from "@aero/mcp";
import { pushForTokenExpiry } from "@aero/notify/alerts";
import { logPush, type PushSender } from "@aero/notify/push";
import { deliver } from "./notifications";

const { mcpTokens, pushSubscriptions } = schema;


export async function warnExpiringTokens(db: Db, send: PushSender = logPush, now = new Date()) {
  const marked = await db
    .update(mcpTokens)
    .set({ expiryWarnedAt: now })
    .where(
      and(
        isNull(mcpTokens.revokedAt),
        isNull(mcpTokens.expiryWarnedAt),
        gt(mcpTokens.expiresAt, now),
        lte(mcpTokens.expiresAt, new Date(now.getTime() + EXPIRY_WARN_DAYS * 86_400_000)),
      ),
    )
    .returning({ id: mcpTokens.id, userId: mcpTokens.userId, name: mcpTokens.name, expiresAt: mcpTokens.expiresAt });
  if (!marked.length) return 0;
  const subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, [...new Set(marked.map((m) => m.userId))]));
  await Promise.all(
    marked.map((t) =>
      deliver(
        db,
        subs.filter((s) => s.userId === t.userId),
        pushForTokenExpiry({ id: t.id, name: t.name, expiresAt: t.expiresAt! }, now),
        send,
      ).catch((e) => console.error(`[mcp] aviso de token vencendo falhou: ${(e as Error).message}`)),
    ),
  );
  return marked.length;
}

