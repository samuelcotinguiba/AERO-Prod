/**
 * Web Push sending (Node only — the browser never imports this).
 *
 * Security:
 *  - VAPID keys come only from the environment; without them nothing is sent (pushes are logged).
 *  - The server POSTs to the subscription's endpoint, so endpoints are restricted to the real push
 *    services (Google, Mozilla, Apple, Microsoft) over https: a user can't make the server call
 *    an internal address (SSRF) by registering a fake "subscription".
 *  - Payloads are encrypted end-to-end to the browser (RFC 8291, done by web-push).
 */
import webpush from "web-push";
import type { PushPayload } from "./alerts";

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)notify\.windows\.com$/,
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && !u.username && !u.password && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

export interface Subscription {
  endpoint: string;
  keys: unknown;
}

/** gone = the browser dropped this subscription (404/410): delete it. */
export type PushSender = (sub: Subscription, payload: PushPayload) => Promise<{ gone: boolean }>;

export interface Vapid {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** "voce@x.com" → "mailto:voce@x.com" (the standard wants a mailto: or https: URL); junk → null. */
export function normalizeSubject(raw: string | undefined): string | null {
  const v = raw?.trim().replace(/^["']|["']$/g, "");
  if (!v) return null;
  if (/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(v) || /^https:\/\/[^\s]+$/i.test(v)) return v;
  if (/^[^@\s:]+@[^@\s]+\.[^@\s]+$/.test(v)) return `mailto:${v}`;
  return null;
}

export function vapidFromEnv(env: NodeJS.ProcessEnv = process.env): Vapid | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = env;
  if (!publicKey || !privateKey) return null;
  const subject = normalizeSubject(env.VAPID_SUBJECT) ?? "mailto:alertas@aero.local";
  return { publicKey, privateKey, subject };
}

export const logPush: PushSender = async (sub, payload) => {
  console.log(`[push] (sem chaves VAPID, só no log) → ${new URL(sub.endpoint).hostname}  ${payload.title} — ${payload.body}`);
  return { gone: false };
};

export function createPushSender(vapid: Vapid | null): PushSender {
  if (!vapid) return logPush;
  return async (sub, payload) => {
    if (!isAllowedPushEndpoint(sub.endpoint)) return { gone: true };
    try {
      await webpush.sendNotification(sub as webpush.PushSubscription, JSON.stringify(payload), {
        vapidDetails: vapid,
        TTL: payload.severity === "critical" ? 24 * 3600 : 4 * 3600,
        urgency: payload.severity === "critical" && !payload.resolved ? "high" : "normal",
        timeout: 10_000,
      });
      return { gone: false };
    } catch (e) {
      const err = e as { statusCode?: number; body?: string; message?: string };
      const code = err.statusCode;
      if (code === 404 || code === 410) return { gone: true };
      // The push service's reason (e.g. Apple: {"reason":"BadJwtToken"}). It never contains our keys.
      const reason = String(err.body ?? err.message ?? "")
        .replace(/\s+/g, " ")
        .slice(0, 160);
      throw new Error(`push recusado por ${new URL(sub.endpoint).hostname} (${code ?? "rede"}): ${reason}`);
    }
  };
}

/** Which push service, in words the person knows. */
export function pushService(host: string) {
  if (host.endsWith("push.apple.com")) return "Apple (Safari / iPhone)";
  if (host.endsWith("googleapis.com")) return "Google (Chrome / Edge / Android)";
  if (host.includes("mozilla")) return "Mozilla (Firefox)";
  if (host.endsWith("notify.windows.com")) return "Microsoft";
  return host;
}

/** A refusal from the push service → what to do about it. */
export function pushHint(reason: string) {
  if (/subject is not a valid/i.test(reason)) return "O VAPID_SUBJECT do .env está em formato inválido: use mailto:seu-email.";
  if (/BadWebPushTopic/i.test(reason)) return "A Apple recusou um cabeçalho da mensagem: atualize o Aero.";
  if (/BadJwtToken|BadJwt/i.test(reason)) return "A Apple recusou o contato do servidor: preencha VAPID_SUBJECT=mailto:seu-email no .env e reinicie.";
  if (/\(403\)|\(401\)/.test(reason)) return "O serviço recusou as chaves: desative e ative as notificações de novo neste aparelho.";
  if (/\(413\)/.test(reason)) return "Mensagem grande demais.";
  if (/\(429\)/.test(reason)) return "O serviço pediu para esperar: tente de novo em alguns minutos.";
  return "O serviço de push não aceitou agora: tente de novo.";
}
