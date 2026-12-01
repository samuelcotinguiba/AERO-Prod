"use client";

import { BellRing, Send, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, api, type PushInfo } from "@/lib/api";
import { deviceState, disablePush, enablePush, syncThisDevice, type DeviceState } from "@/lib/push";

const TEXT: Record<DeviceState, { title: string; hint: string }> = {
  unsupported: { title: "Este navegador não recebe push", hint: "Use o Chrome, Edge, Firefox ou Safari atualizados." },
  "ios-install": {
    title: "No iPhone, instale o Aero primeiro",
    hint: "Toque em Compartilhar → Adicionar à Tela de Início, abra o Aero pelo ícone e volte aqui. O iOS só entrega push para apps instalados (iOS 16.4+).",
  },
  denied: { title: "Notificações bloqueadas", hint: "Você recusou antes. Libere nas configurações do navegador (cadeado ao lado do endereço → Notificações) e recarregue." },
  off: { title: "Desligado neste aparelho", hint: "Ative para receber os alertas dos seus sites aqui, mesmo com o app fechado." },
  on: { title: "Ligado neste aparelho", hint: "Os alertas chegam aqui conforme a regra de cada site abaixo." },
};

/** "This device": turn push on/off here and send a test. */
export function PushDevice({ className = "mb-4 max-w-3xl" }: { className?: string } = {}) {
  const [state, setState] = useState<DeviceState | null>(null);
  const [info, setInfo] = useState<PushInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  useEffect(() => {
    void api<PushInfo>("/api/me/push")
      .catch(() => null)
      .then(async (i) => {
        setInfo(i);
        setState(i?.publicKey ? await syncThisDevice(i.publicKey) : await deviceState());
      });
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNote(null);
    try {
      await fn();
    } finally {
      setBusy(false);
      setState(await deviceState());
    }
  }

  const enable = () =>
    run(async () => {
      if (!info?.publicKey) return setNote({ text: "O servidor ainda não tem as chaves de push. Quem administra o Aero roda npm run push:keys e reinicia.", tone: "error" });
      try {
        await enablePush(info.publicKey);
        setNote({ text: "Pronto! Toque em “Enviar teste” para ver como chega.", tone: "ok" });
      } catch (e) {
        const m = (e as Error).message;
        setNote({
          text:
            m === "denied"
              ? "Você bloqueou as notificações. Libere nas configurações do navegador."
              : m === "dismissed"
                ? "Você fechou o pedido sem responder. Tente de novo."
                : "Não consegui ativar. Tente de novo.",
          tone: "error",
        });
      }
    });

  const test = () =>
    run(async () => {
      try {
        const r = await api<{ configured: boolean; sent: number; failed: { service: string; hint: string }[] }>("/api/me/push/test", { method: "POST" });
        const ok = r.sent
          ? `Enviado para ${r.sent} ${r.sent === 1 ? "aparelho" : "aparelhos"}: deve chegar em segundos. Se não aparecer, confira Ajustes do Sistema → Notificações (o navegador precisa estar permitido) e se o modo Foco está desligado.`
          : "";
        const bad = r.failed.map((f) => `${f.service}: ${f.hint}`).join(" ");
        setNote(
          r.failed.length
            ? { text: [ok, bad].filter(Boolean).join(" · "), tone: "error" }
            : r.sent
              ? { text: ok, tone: "ok" }
              : { text: "Nenhum aparelho recebeu. Desative e ative de novo.", tone: "error" },
        );
      } catch (e) {
        setNote({ text: e instanceof ApiError && e.message ? e.message : "Não consegui enviar o teste.", tone: "error" });
      }
    });

  const t = state ? TEXT[state] : null;
  return (
    <section className={`glass p-5 sm:p-6 ${className}`} aria-labelledby="device-title">
      <div className="flex items-start gap-3">
        <span className="tile flex size-9 shrink-0 items-center justify-center">
          <Smartphone className={`size-4 ${state === "on" ? "text-ok" : "text-ink-soft"}`} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="device-title" className="text-[14px] font-semibold text-ink">
            {t ? t.title : "Este aparelho"}
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{t ? t.hint : "Conferindo…"}</p>
          {info && info.devices > 0 ? (
            <p className="mt-1 font-mono text-[11px] text-ink-faint">
              {info.devices} {info.devices === 1 ? "aparelho inscrito" : "aparelhos inscritos"} na sua conta
            </p>
          ) : null}
        </div>
      </div>
      {state === "off" || state === "on" ? (
        <div className="mt-4 flex flex-wrap gap-2 sm:pl-12">
          {state === "off" ? (
            <button type="button" className="btn btn-ember h-10 text-[13px]" disabled={busy} onClick={enable}>
              <BellRing className="size-4" /> Ativar notificações
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-ember h-10 text-[13px]" disabled={busy} onClick={test}>
                <Send className="size-4" /> Enviar teste
              </button>
              <button type="button" className="btn btn-ghost h-10 text-[13px]" disabled={busy} onClick={() => run(async () => disablePush())}>
                Desativar aqui
              </button>
            </>
          )}
        </div>
      ) : null}
      {note ? (
        <p role="status" className={`mt-3 text-[12px] sm:pl-12 ${note.tone === "ok" ? "text-ok" : "text-ember"}`}>
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
