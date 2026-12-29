import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { organization } from "better-auth/plugins/organization";
import { twoFactor } from "better-auth/plugins/two-factor";
import { passkey } from "@better-auth/passkey";
import { schema, type Db } from "@aero/db";
import { sendMail } from "@aero/notify/mailer";

/** The public origin people use (the web app proxies /api/auth to this server). */
const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

/** Social logins switch on only when their credentials exist in .env. */
function socialProviders(): BetterAuthOptions["socialProviders"] {
  const env = process.env;
  return {
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
      : {}),
    ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
      ? { github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } }
      : {}),
    ...(env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET
      ? { apple: { clientId: env.APPLE_CLIENT_ID, clientSecret: env.APPLE_CLIENT_SECRET } }
      : {}),
  };
}

export function enabledSocialProviders() {
  return Object.keys(socialProviders() ?? {});
}

export function createAuth(db: Db) {
  const providers = socialProviders();
  return betterAuth({
    appName: "Aero",
    baseURL: appUrl,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: [appUrl, ...(providers && "apple" in providers ? ["https://appleid.apple.com"] : [])],
    database: drizzleAdapter(db, { provider: "pg", schema }),
    // Session check from a signed cookie (5 min) instead of a database round trip on every request.
    // A forged cookie fails the signature; a revoked session stops working within 5 minutes.
    session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },

    // Brute force: limits per IP on the login and account routes (on in development too, so it gets tested).
    // Everything else under /api has its own limiter in server.ts.
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/*": { window: 60, max: Number(process.env.RATE_LIMIT_LOGIN_PER_MIN) || 5 },
        "/sign-up/*": { window: 60, max: 3 },
        "/forget-password": { window: 60, max: 3 },
        "/request-password-reset": { window: 60, max: 3 },
        "/reset-password": { window: 60, max: 5 },
        // The web server asks this on every page for everyone, from one address (proxy.ts): no limit here.
        // It only checks a signed cookie, and guessing a session token is not feasible.
        "/get-session": false,
        "/two-factor/*": { window: 60, max: 5 },
        "/send-verification-email": { window: 60, max: 3 },
      },
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      async sendResetPassword({ user, url }) {
        await sendMail({
          to: user.email,
          subject: "Redefinir sua senha no Aero",
          text: `Olá, ${user.name}.\n\nPara criar uma nova senha, abra o link abaixo (vale por 1 hora):\n${url}\n\nSe não foi você, ignore este e-mail.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      async sendVerificationEmail({ user, url }) {
        await sendMail({
          to: user.email,
          subject: "Confirme seu e-mail no Aero",
          text: `Olá, ${user.name}.\n\nConfirme seu e-mail para ativar a conta:\n${url}`,
        });
      },
    },
    socialProviders: providers,
    databaseHooks: {
      user: {
        create: {
          // Every account gets its own "Pessoal" organization, owned by them.
          async after(created) {
            const orgId = crypto.randomUUID();
            await db.insert(schema.organization).values({
              id: orgId,
              name: "Pessoal",
              slug: `pessoal-${created.id.slice(0, 8).toLowerCase()}`,
            });
            await db.insert(schema.member).values({ id: crypto.randomUUID(), organizationId: orgId, userId: created.id, role: "owner" });
          },
        },
      },
    },
    account: { accountLinking: { enabled: true, trustedProviders: ["google", "github", "apple"] } },

    plugins: [
      // Organizations are the tenant boundary; sites (our tables) are the sharing unit inside one.
      organization(),
      // Second factor via authenticator app (Google Authenticator, 1Password, Authy…) + backup codes.
      twoFactor({ issuer: "Aero" }),
      // Passwordless sign-in with Face ID / Touch ID / Windows Hello / security keys.
      passkey({ rpID: new URL(appUrl).hostname, rpName: "Aero", origin: appUrl }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
