"use client";

import { clearBoardCache } from "@/lib/board-store";
import { disablePush } from "@/lib/push";
import { Check, CircleX, LogOut, MailWarning } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PERMISSIONS, ROLES } from "@aero/permissions";
import { AuthHeader } from "@/components/auth/auth-shell";
import { FormError } from "@/components/auth/fields";
import { ROLE_ICON } from "@/components/sites/access-editor";
import { ApiError, api, type InvitePreview } from "@/lib/api";
import { authClient } from "@/lib/auth-client";

const DEAD: Record<string, { title: string; text: string }> = {
  expired: { title: "Este convite expirou", text: "Peça para quem te convidou reenviar — leva um clique." },
  revoked: { title: "Este convite foi cancelado", text: "Fale com quem te convidou se ainda precisar de acesso." },
  accepted: { title: "Convite já usado", text: "Este convite já foi aceito. Se foi você, é só entrar." },
  NOT_FOUND: { title: "Convite não encontrado", text: "O link pode estar incompleto. Copie-o de novo do e-mail." },
};

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const [inv, setInv] = useState<InvitePreview | null>(null);
  const [dead, setDead] = useState<keyof typeof DEAD | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const here = `/convite/${token}`;

  useEffect(() => {
    api<InvitePreview>(`/api/invitations/${token}`)
      .then((d) => {
        setInv(d);
        if (d.status !== "pending") setDead(d.status);
      })
      .catch((e) => (e instanceof ApiError && e.status === 404 ? setDead("NOT_FOUND") : setError("Não consegui abrir o convite agora.")));
  }, [token]);

  if (dead) {
    return (
      <div className="flex flex-col items-center gap-4 py-2 text-center">
        <span className="tile flex size-12 items-center justify-center">
          <CircleX className="size-6 text-ink-soft" />
        </span>
        <AuthHeader eyebrow="Convite" title={DEAD[dead]!.title} subtitle={DEAD[dead]!.text} />
        <Link href="/entrar" className="btn btn-ghost">
          Ir para entrar
        </Link>
      </div>
    );
  }
  if (!inv) return error ? <FormError message={error} /> : <div className="h-64 animate-pulse rounded-[10px] bg-raised/40" />;

  const Icon = ROLE_ICON[inv.role];

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const { siteId } = await api<{ siteId: string }>(`/api/invitations/${token}/accept`, { method: "POST" });
      window.location.href = `/sites/${siteId}`;
    } catch {
      setError("Não foi possível aceitar o convite. Recarregue a página e tente de novo.");
      setBusy(false);
    }
  }

  return (
    <>
      <AuthHeader
        eyebrow="Você foi convidado"
        title={inv.siteName}
        subtitle={
          <>
            <b className="text-ink">{inv.inviterName}</b> te convidou para cuidar deste site no Aero.
          </>
        }
      />

      <div className="well mb-5 p-4">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-ember" />
          <span className="text-[14px] font-semibold text-ink">{ROLES[inv.role].label}</span>
          <span className="ml-auto font-mono text-[10px] text-ink-faint">vale até {new Date(inv.expiresAt).toLocaleDateString("pt-BR")}</span>
        </div>
        <ul className="mt-3 flex flex-col gap-1.5">
          {inv.permissions
            .filter((p) => p !== "site.view")
            .map((p) => (
              <li key={p} className="flex items-start gap-2 text-[12px] text-ink-soft">
                <Check className="mt-0.5 size-3.5 shrink-0 text-ok" /> {PERMISSIONS[p]}
              </li>
            ))}
        </ul>
      </div>

      <FormError message={error} />

      {!inv.signedInAs ? (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] text-ink-soft">
            Entre ou crie a conta com o e-mail convidado: <span className="font-mono text-ink">{inv.emailHint}</span>
          </p>
          <Link href={`/entrar?next=${encodeURIComponent(here)}`} className="btn btn-ember h-11 text-sm">
            Entrar para aceitar
          </Link>
          <Link href={`/criar-conta?next=${encodeURIComponent(here)}`} className="btn btn-ghost h-11 text-sm">
            Criar conta
          </Link>
        </div>
      ) : inv.canAccept ? (
        <button type="button" onClick={accept} disabled={busy} className="btn btn-ember h-11 w-full text-sm">
          <Check className="size-4" /> Aceitar convite
        </button>
      ) : inv.blocker === "EMAIL_MISMATCH" ? (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] leading-relaxed text-ink-soft">
            Você entrou como <span className="font-mono text-ink">{inv.signedInAs}</span>, mas este convite é para <span className="font-mono text-ink">{inv.emailHint}</span>. Por segurança, só esse
            e-mail pode aceitar.
          </p>
          <button
            type="button"
            className="btn btn-ember h-11 text-sm"
            onClick={async () => {
              clearBoardCache(); // RAM copies of boards go with the session
              await disablePush(); // this device stops getting this account's alerts
              await authClient.signOut();
              window.location.href = `/entrar?next=${encodeURIComponent(here)}`;
            }}
          >
            <LogOut className="size-4" /> Sair e entrar com outra conta
          </button>
        </div>
      ) : inv.blocker === "EMAIL_NOT_VERIFIED" ? (
        <div className="flex flex-col gap-3">
          <p className="flex items-start gap-2 text-[13px] leading-relaxed text-ink-soft">
            <MailWarning className="mt-0.5 size-4 shrink-0 text-warn" />
            Confirme seu e-mail para aceitar — é assim que garantimos que o convite chegou à pessoa certa.
          </p>
          <button
            type="button"
            disabled={resent}
            className="btn btn-ember h-11 text-sm disabled:opacity-60"
            onClick={async () => {
              await authClient.sendVerificationEmail({ email: inv.signedInAs!, callbackURL: here });
              setResent(true);
            }}
          >
            {resent ? "Link enviado — confira sua caixa de entrada" : "Enviar link de confirmação"}
          </button>
        </div>
      ) : null}
    </>
  );
}
