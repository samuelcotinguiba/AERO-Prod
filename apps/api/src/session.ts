import type { FastifyReply, FastifyRequest } from "fastify";
import type { Auth } from "./auth";

export type SessionUser = { id: string; name: string; email: string; emailVerified: boolean };

export function sessionHelpers(auth: Auth) {
  async function sessionUser(request: FastifyRequest): Promise<SessionUser | null> {
    const headers = new Headers();
    for (const [k, v] of Object.entries(request.headers)) if (v) headers.append(k, String(v));
    const s = await auth.api.getSession({ headers });
    return s ? (s.user as SessionUser) : null;
  }

  async function requireUser(request: FastifyRequest, reply: FastifyReply) {
    const u = await sessionUser(request);
    if (!u) reply.status(401).send({ error: "UNAUTHORIZED" });
    return u;
  }

  return { sessionUser, requireUser };
}
