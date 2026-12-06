import { describe, expect, it, vi } from "vitest";
import { sendMail } from "./mailer";

const mail = { to: "voce@exemplo.com", subject: "Confirme", text: "link" };

describe("e-mail", () => {
  it("without a key: prints, sends nothing", async () => {
    const f = vi.fn();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await sendMail(mail, {}, f as never);
    expect(f).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join("\n")).toContain("Confirme");
    log.mockRestore();
  });
  it("with a key: posts to Resend with the default sender", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await sendMail(mail, { RESEND_API_KEY: "re_chave_isca_123" }, f as never);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(String(init.body))).toMatchObject({ from: "Aero <onboarding@resend.dev>", to: ["voce@exemplo.com"] });
    log.mockRestore();
  });
  it("refused: never logs the key; dev falls back to the terminal, production fails loudly", async () => {
    const f = vi.fn(async () => new Response('{"message":"bad key re_chave_isca_123"}', { status: 403 }));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await sendMail(mail, { RESEND_API_KEY: "re_chave_isca_123" }, f as never);
    expect(err.mock.calls.flat().join("\n")).not.toContain("re_chave_isca_123");
    expect(log.mock.calls.flat().join("\n")).toContain("use o link daqui");
    await expect(sendMail(mail, { RESEND_API_KEY: "re_chave_isca_123", NODE_ENV: "production" }, f as never)).rejects.toThrow();
    err.mockRestore();
    log.mockRestore();
  });
  it("SMTP (Gmail without a domain): wins over Resend, sends from the account, app password without spaces", async () => {
    const sent: unknown[] = [];
    let opts: unknown;
    const make = async (o: unknown) => ((opts = o), { sendMail: async (m: unknown) => void sent.push(m) });
    const f = vi.fn();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await sendMail(mail, { SMTP_HOST: "smtp.gmail.com", SMTP_USER: "aero.alertas@gmail.com", SMTP_PASS: "abcd efgh ijkl mnop", RESEND_API_KEY: "re_x" }, f as never, make as never);
    expect(f).not.toHaveBeenCalled();
    expect(opts).toMatchObject({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: "aero.alertas@gmail.com", pass: "abcdefghijklmnop" } });
    expect(sent).toEqual([{ from: "Aero <aero.alertas@gmail.com>", to: "voce@exemplo.com", subject: "Confirme", text: "link" }]);
    expect(log.mock.calls.flat().join("\n")).not.toContain("abcdefghijklmnop");
    log.mockRestore();
  });
  it("SMTP on 587 requires STARTTLS; a refused login never shows the password and fails in production", async () => {
    let opts: unknown;
    const make = async (o: unknown) => ((opts = o), { sendMail: async () => Promise.reject(new Error("535-5.7.8 Username and Password not accepted for abcdefghijklmnop")) });
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = { SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "587", SMTP_USER: "a@gmail.com", SMTP_PASS: "abcdefghijklmnop" };
    await sendMail(mail, env, vi.fn() as never, make as never);
    expect(opts).toMatchObject({ port: 587, secure: false, requireTLS: true });
    expect(err.mock.calls.flat().join("\n")).not.toContain("abcdefghijklmnop");
    expect(err.mock.calls.flat().join("\n")).toMatch(/senha de app/);
    await expect(sendMail(mail, { ...env, NODE_ENV: "production" }, vi.fn() as never, make as never)).rejects.toThrow();
    err.mockRestore();
    log.mockRestore();
  });
});
