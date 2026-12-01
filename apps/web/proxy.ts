import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { isPublicPath } from "./lib/safe-next";

/**
 * Login gate, on by default for every screen — including paths that don't exist, like /admin.
 * The session is confirmed with the API (a forged or expired cookie doesn't pass); fails closed
 * if the API can't answer. Every API route still checks session and site permissions on its own.
 */
const API = process.env.API_URL ?? "http://localhost:4000";

async function hasValidSession(request: NextRequest) {
  if (!getSessionCookie(request)) return false;
  try {
    const res = await fetch(`${API}/api/auth/get-session`, {
      headers: { cookie: request.headers.get("cookie") ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { session?: unknown } | null;
    return Boolean(body?.session);
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  // Dev-only escape hatch to look at screens without the database. Never in production.
  if (process.env.NODE_ENV !== "production" && process.env.AUTH_OPTIONAL === "1") return NextResponse.next();

  if (await hasValidSession(request)) return NextResponse.next();

  const url = new URL("/entrar", request.url);
  url.searchParams.set("next", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except the API (it checks sessions itself), Next internals and public static files.
  // "api/" with the slash: paths like /apiadmin still go through the gate.
  // Icons and sw.js must be reachable without a session: Safari fetches the notification/site icon
  // without cookies, and the browser re-checks sw.js on its own.
  matcher: ["/((?!api/|_next/static|_next/image|icon.svg|icon-192.png|icon-512.png|favicon.ico|favicon-32.png|apple-touch-icon.png|sw.js|manifest.webmanifest).*)"],
};
