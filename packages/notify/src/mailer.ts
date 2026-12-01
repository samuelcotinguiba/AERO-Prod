/**
 * Outgoing e-mail (confirm e-mail, reset password, invites, digests).
 *
 *  - With RESEND_API_KEY: sent through Resend (https://resend.com).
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

export async function sendMail(mail: Mail, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch): Promise<void> {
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
