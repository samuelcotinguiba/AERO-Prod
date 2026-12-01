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
});
