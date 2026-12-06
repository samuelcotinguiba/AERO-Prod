/**
 * Outgoing e-mail (confirm e-mail, reset password, invites, digests).
 *
 *  - With SMTP_HOST + SMTP_USER + SMTP_PASS: sent by SMTP. Without a domain of your own, a Gmail account
 *    with an app password (needs 2-Step Verification) delivers to anyone: smtp.gmail.com, port 465,
 *    up to 500 e-mails a day on a personal account. Oracle Cloud blocks port 25, not 465/587.
 *  - Else with RESEND_API_KEY: sent through Resend (https://resend.com).
 *    Without your own verified domain, use EMAIL_FROM="Aero <onboarding@resend.dev>": Resend then
 *    delivers only to the e-mail of the Resend account itself (enough for personal use / testing).
 *  - Without it (or if sending fails outside production): printed to the API terminal, so every
 *    flow stays testable. The key is never logged.
 */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

function printMail(mail: Mail, why = "modo dev — nada foi enviado") {
  console.log(
    [
      "",
      `┌─ e-mail (${why}) ─────────────────`,
      `│ para:    ${mail.to}`,
      `│ assunto: ${mail.subject}`,
      "│",
      ...mail.text.split("\n").map((l) => `│ ${l}`),
      "└────────────────────────────────────────────────────────",
      "",
    ].join("\n"),
  );
}

export interface SmtpOptions {
  host: string;
  port: number;
  /** true on 465 (TLS from the start); 587 upgrades with STARTTLS, which is then required. */
  secure: boolean;
  requireTLS: boolean;
  auth: { user: string; pass: string };
  connectionTimeout: number;
}
export type SmtpTransport = { sendMail(m: { from: string; to: string; subject: string; text: string }): Promise<unknown> };
const nodemailerTransport = async (o: SmtpOptions): Promise<SmtpTransport> => (await import("nodemailer")).createTransport(o);

/** SMTP settings from the environment, or null when SMTP is not configured. */
export function smtpOptions(env: NodeJS.ProcessEnv): SmtpOptions | null {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS?.replace(/\s+/g, ""); // Google shows app passwords in groups of 4: "abcd efgh …"
  if (!host || !user || !pass) return null;
  const port = Number(env.SMTP_PORT) || 465;
  return { host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, connectionTimeout: 10_000 };
}

export async function sendMail(mail: Mail, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch, makeTransport: (o: SmtpOptions) => Promise<SmtpTransport> = nodemailerTransport): Promise<void> {
  const smtp = smtpOptions(env);
  if (smtp) {
    // Gmail rewrites any other sender to the account itself, so the default sender is the account.
    const from = env.EMAIL_FROM?.trim() || `Aero <${smtp.auth.user}>`;
    try {
      await (await makeTransport(smtp)).sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text });
      return void console.log(`[e-mail] enviado por SMTP (${smtp.host}) → ${mail.to} · ${mail.subject}`);
    } catch (e) {
      const reason = String((e as Error).message ?? e).split(smtp.auth.pass).join("•••");
      console.error(`[e-mail] não enviado para ${mail.to}: ${reason}`);
      if (/535|Username and Password not accepted|BadCredentials/i.test(reason)) console.error("[e-mail] O Gmail recusou o login: use uma senha de app (myaccount.google.com/apppasswords, exige verificação em duas etapas), não a senha da conta.");
      if (env.NODE_ENV === "production") throw new Error("Não foi possível enviar o e-mail agora.");
      return printMail(mail, "falhou o envio — use o link daqui");
    }
  }
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return printMail(mail);
  const from = env.EMAIL_FROM?.trim() || "Aero <onboarding@resend.dev>";
  try {
    const res = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return void console.log(`[e-mail] enviado pelo Resend → ${mail.to} · ${mail.subject}`);
    const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
    throw new Error(`Resend recusou (${res.status}): ${body}`);
  } catch (e) {
    const reason = (e as Error).message.split(key).join("•••");
    console.error(`[e-mail] não enviado para ${mail.to}: ${reason}`);
    if (/onboarding@resend\.dev|testing emails|own email|verify a domain/i.test(reason))
      console.error("[e-mail] Sem domínio verificado, o Resend só entrega para o e-mail da sua conta no Resend (EMAIL_FROM=Aero <onboarding@resend.dev>).");
    // Outside production the flow continues with the link in the terminal; in production the caller must know.
    if (env.NODE_ENV === "production") throw new Error("Não foi possível enviar o e-mail agora.");
    printMail(mail, "falhou o envio — use o link daqui");
  }
}
