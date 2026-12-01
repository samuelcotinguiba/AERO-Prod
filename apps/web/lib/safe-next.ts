/**
 * Where to go after login. Only same-site paths: rejects "//evil.com" and "/\evil.com"
 * (browsers read a backslash as a slash), absolute URLs and control characters.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/";
  return raw;
}

/** Screens anyone can open without logging in. Everything else requires a valid session. */
export const PUBLIC_PATHS = ["/entrar", "/criar-conta", "/recuperar-senha", "/redefinir-senha", "/convite"];

export const isPublicPath = (pathname: string) => PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
