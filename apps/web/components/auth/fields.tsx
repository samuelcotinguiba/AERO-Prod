"use client";

import { Eye, EyeOff, LoaderCircle, TriangleAlert } from "lucide-react";
import { useId, useState, type InputHTMLAttributes } from "react";

export function Field({
  label,
  hint,
  error,
  trailing,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: React.ReactNode; error?: string; trailing?: React.ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[12px] font-medium text-ink-soft">
          {label}
        </label>
        {hint}
      </div>
      <div
        className={`well flex h-11 items-center gap-2 px-3.5 transition-colors focus-within:border-ember ${
          error ? "border-ember/60" : ""
        }`}
      >
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          className="h-full w-full min-w-0 bg-transparent text-[14px] text-ink placeholder:text-ink-faint focus:outline-none"
          {...input}
        />
        {trailing}
      </div>
      {error ? (
        <p id={`${id}-err`} className="text-[12px] text-ember">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function PasswordField(props: Omit<Parameters<typeof Field>[0], "type" | "trailing">) {
  const [show, setShow] = useState(false);
  return (
    <Field
      {...props}
      type={show ? "text" : "password"}
      trailing={
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Esconder senha" : "Mostrar senha"}
          className="text-ink-faint hover:text-ink"
        >
          {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      }
    />
  );
}

/** Strength from length + variety; shown as a 4-step meter (no color-only: has a label). */
export function passwordStrength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { score: 0, label: "" };
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  if (pw.length < 10) s = Math.min(s, 1);
  const labels = ["", "fraca", "razoável", "boa", "forte"];
  return { score: s as 0 | 1 | 2 | 3 | 4, label: labels[s]! };
}

export function StrengthMeter({ password }: { password: string }) {
  const { score, label } = passwordStrength(password);
  const color = score <= 1 ? "bg-ember" : score === 2 ? "bg-warn" : "bg-ok";
  return (
    <div className="flex items-center gap-2" aria-live="polite">
      <div className="flex flex-1 gap-1">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i <= score ? color : "bg-line"}`} />
        ))}
      </div>
      <span className="w-16 text-right font-mono text-[10px] text-ink-faint">{label || "mín. 10"}</span>
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-ember/30 bg-ember/[0.07] px-3 py-2.5 text-[13px] text-ink">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-ember" />
      {message}
    </div>
  );
}

export function Submit({ loading, children, variant = "ember" }: { loading?: boolean; children: React.ReactNode; variant?: "ember" | "ghost" }) {
  return (
    <button type="submit" disabled={loading} className={`btn btn-${variant} h-11 w-full text-sm disabled:opacity-70`}>
      {loading ? <LoaderCircle className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}

export function Divider({ children }: { children: React.ReactNode }) {
  return (
    <div className="my-5 flex items-center gap-3">
      <span className="h-px flex-1 bg-line" />
      <span className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">{children}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/** Maps Better Auth error codes to plain Portuguese. */
export function authErrorMessage(err: { code?: string; message?: string; status?: number } | null | undefined): string {
  if (!err) return "Algo deu errado. Tente de novo.";
  const map: Record<string, string> = {
    INVALID_EMAIL_OR_PASSWORD: "E-mail ou senha incorretos.",
    USER_ALREADY_EXISTS: "Já existe uma conta com esse e-mail. Tente entrar.",
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Já existe uma conta com esse e-mail. Tente entrar.",
    PASSWORD_TOO_SHORT: "A senha precisa ter pelo menos 10 caracteres.",
    EMAIL_NOT_VERIFIED: "Confirme seu e-mail antes de entrar — enviamos um link.",
    INVALID_TWO_FACTOR_CODE: "Código inválido. Confira o app autenticador e tente de novo.",
    INVALID_CODE: "Código inválido. Confira o app autenticador e tente de novo.",
    INVALID_BACKUP_CODE: "Código de backup inválido ou já usado.",
    TOO_MANY_ATTEMPTS: "Muitas tentativas. Aguarde alguns minutos.",
    INVALID_TOKEN: "Este link expirou ou já foi usado. Peça um novo.",
  };
  if (err.code && map[err.code]) return map[err.code]!;
  if (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 500)
    return "Não consegui falar com o servidor. A API e o banco estão rodando?";
  return err.message ?? "Algo deu errado. Tente de novo.";
}
