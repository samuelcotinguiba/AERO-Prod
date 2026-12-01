"use client";

import { createAuthClient } from "better-auth/react";
import { organizationClient, twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";

export const authClient = createAuthClient({
  plugins: [
    organizationClient(),
    passkeyClient(),
    twoFactorClient({
      // Password was right but the account has 2FA on: ask for the authenticator code.
      onTwoFactorRedirect() {
        const next = new URLSearchParams(window.location.search).get("next");
        window.location.href = `/entrar/2fa${next ? `?next=${encodeURIComponent(next)}` : ""}`;
      },
    }),
  ],
});

export type SocialProvider = "google" | "github" | "apple";

export interface AuthMeta {
  social: SocialProvider[];
  passkey: boolean;
  twoFactor: boolean;
}

export async function fetchAuthMeta(): Promise<AuthMeta> {
  try {
    const r = await fetch("/api/meta/auth", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    return (await r.json()) as AuthMeta;
  } catch {
    // API offline: show every method, disabled, so the screen still renders honestly.
    return { social: [], passkey: true, twoFactor: true };
  }
}

/** Only allow same-site relative redirects after login (no open redirect). */
export { safeNext } from "./safe-next";
