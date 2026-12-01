"use client";

import { ArrowRight, Globe, Plus, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ROLES } from "@aero/permissions";
import { AppShell, PageHeader } from "@/components/app-shell";
import { Field, FormError } from "@/components/auth/fields";
import { Sheet } from "@/components/sites/sheet";
import { ROLE_ICON } from "@/components/sites/access-editor";
import { ApiError, api, type SiteSummary } from "@/lib/api";

function NewSiteSheet({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    if (name.trim().length < 2) return setError("Dê um nome ao site.");
    setBusy(true);
    try {
      await api("/api/sites", { method: "POST", json: { name: name.trim(), ...(url ? { url } : {}) } });
      setName("");
      setUrl("");
      onCreated();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError && e.code === "INVALID" ? "Confira o nome e o endereço." : "Não foi possível criar o site.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow="Sites"
      title="Novo site"
      footer={
        <button type="button" onClick={submit} disabled={busy} className="btn btn-ember h-11 w-full text-sm">
          Criar site
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[13px] leading-relaxed text-ink-soft">
          Um site agrupa recursos de vários provedores — por exemplo, o serviço no Render, o banco no Supabase e a zona na Cloudflare de uma mesma loja. Você convida pessoas para o site, e elas só veem o que está nele.
        </p>
        <FormError message={error} />
        <Field label="Nome" value={name} onChange={(e) => setName(e.target.value)} placeholder="Loja do João" />
        <Field label="Endereço (opcional)" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://lojadojoao.com.br" />
        <p className="font-mono text-[11px] text-ink-faint">Os recursos são adicionados ao site depois que as integrações estiverem conectadas.</p>
      </div>
    </Sheet>
  );
}

export default function SitesPage() {
  const [sites, setSites] = useState<SiteSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function load() {
    try {
      setSites(await api<SiteSummary[]>("/api/sites"));
      setError(null);
    } catch {
      setError("Não consegui carregar os sites. A API e o banco estão rodando?");
      setSites([]);
    }
  }
  useEffect(() => {
    load();
  }, []);

  return (
    <AppShell active="sites">
      <PageHeader eyebrow="Compartilhamento" title="Sites e pessoas">
        <button type="button" className="btn btn-iris" onClick={() => setCreating(true)}>
          <Plus className="size-4" strokeWidth={2.5} /> Novo site
        </button>
      </PageHeader>

      <FormError message={error} />

      {sites === null ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="glass h-36 animate-pulse" />
          ))}
        </div>
      ) : sites.length === 0 && !error ? (
        <section className="glass flex flex-col items-center gap-3 p-10 text-center">
          <span className="tile flex size-12 items-center justify-center">
            <Globe className="size-6 text-primary" />
          </span>
          <h2 className="text-[15px] font-semibold text-ink">Nenhum site ainda</h2>
          <p className="max-w-sm text-[13px] text-ink-soft">Crie um site para agrupar recursos e convidar amigos para cuidar dele com você.</p>
          <button type="button" className="btn btn-ember mt-2" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> Criar primeiro site
          </button>
        </section>
      ) : (
        <div className="stack-grid grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {sites.map((s) => {
            const Icon = ROLE_ICON[s.myRole ?? "viewer"];
            return (
              <Link key={s.id} href={`/sites/${s.id}`} className="glass group flex flex-col gap-4 p-5 transition-colors hover:border-secondary/40">
                <div className="flex items-start gap-3">
                  <span className="tile flex size-10 shrink-0 items-center justify-center font-mono text-[12px] font-semibold text-ink-soft">
                    {s.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join("")
                      .toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-semibold text-ink">{s.name}</h2>
                    <p className="truncate font-mono text-[11px] text-ink-faint">{s.url ? s.url.replace(/^https?:\/\//, "") : "sem endereço"}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-line pt-3 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 text-ink-soft">
                    <Users className="size-3.5" /> {s.members} {s.members === 1 ? "pessoa" : "pessoas"}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-ink-soft">
                    <Icon className="size-3.5 text-ember" />
                    {s.isOrgOwner ? "Seu" : ROLES[s.myRole ?? "viewer"].label}
                    <ArrowRight className="size-3.5 text-ink-faint transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <NewSiteSheet open={creating} onClose={() => setCreating(false)} onCreated={load} />
    </AppShell>
  );
}
