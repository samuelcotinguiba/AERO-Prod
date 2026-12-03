"use client";

import { ArrowLeft, Clock, MailWarning, Pencil, RotateCw, SquareKanban, Trash2, UserPlus, X, FileBarChart } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ALL_PERMISSIONS, ROLES, type Permission } from "@aero/permissions";
import { AppShell, PageHeader } from "@/components/app-shell";
import { FormError } from "@/components/auth/fields";
import { AlertRules } from "@/components/sites/alert-rules";
import { AccessEditor, ROLE_ICON, tweaksSummary, type Access } from "@/components/sites/access-editor";
import { InviteSheet, TtlPicker, type Ttl } from "@/components/sites/invite-sheet";
import { Sheet } from "@/components/sites/sheet";
import { ApiError, api, relativeTime, type SiteInvite, type SiteMember, type SitePeople } from "@/lib/api";

function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-primary to-secondary text-[11px] font-bold text-bg shadow-[inset_0_1px_0_rgb(255_255_255/0.5)]">
      {initials}
    </span>
  );
}

function RolePill({ access }: { access: Access }) {
  const Icon = ROLE_ICON[access.role];
  const tweaks = tweaksSummary(access);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg/50 px-2.5 py-0.5 text-[12px] font-medium text-ink">
        <Icon className="size-3.5 text-ember" /> {ROLES[access.role].label}
      </span>
      {tweaks.map((t) => (
        <span key={t} className="rounded-full border border-line px-2 py-0.5 font-mono text-[10px] text-ink-soft">
          {t}
        </span>
      ))}
    </span>
  );
}

function EditAccessSheet({ member, siteId, grantable, onClose, onDone }: { member: SiteMember | null; siteId: string; grantable: readonly Permission[]; onClose: () => void; onDone: () => void }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setAccess(member ? { role: member.role, grants: member.grants, revokes: member.revokes } : null);
    setError(null);
  }, [member]);
  if (!member || !access) return null;
  return (
    <Sheet
      open
      onClose={onClose}
      eyebrow={member.name}
      title="Editar acesso"
      footer={
        <button
          type="button"
          className="btn btn-ember h-11 w-full text-sm"
          onClick={async () => {
            try {
              await api(`/api/sites/${siteId}/members/${member.id}`, { method: "PATCH", json: access });
              onDone();
              onClose();
            } catch (e) {
              setError(e instanceof ApiError && e.message !== e.code ? e.message : "Não foi possível salvar.");
            }
          }}
        >
          Salvar acesso
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        <AccessEditor value={access} onChange={setAccess} grantable={grantable} />
      </div>
    </Sheet>
  );
}

function ConfirmRemove({ member, siteId, onClose, onDone }: { member: SiteMember | null; siteId: string; onClose: () => void; onDone: () => void }) {
  if (!member) return null;
  return (
    <Sheet
      open
      onClose={onClose}
      eyebrow="Remover acesso"
      title={`Remover ${member.name.split(" ")[0]}?`}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost h-11 flex-1" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-ember h-11 flex-1"
            onClick={async () => {
              await api(`/api/sites/${siteId}/members/${member.id}`, { method: "DELETE" });
              onDone();
              onClose();
            }}
          >
            <Trash2 className="size-4" /> Remover
          </button>
        </div>
      }
    >
      <p className="text-[13px] leading-relaxed text-ink-soft">
        {member.name} deixa de ver este site e para de receber notificações dele na hora. O histórico de atividade guarda o que essa pessoa fez até aqui.
      </p>
    </Sheet>
  );
}

function InviteRow({ inv, siteId, onChange }: { inv: SiteInvite; siteId: string; onChange: () => void }) {
  const [resending, setResending] = useState(false);
  const [ttl, setTtl] = useState<Ttl>("7d");
  const expired = inv.status === "expired";
  return (
    <li className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-full border border-dashed ${expired ? "border-line" : "border-ember/50"}`}>
          {expired ? <MailWarning className="size-4 text-ink-faint" /> : <Clock className="size-4 text-ember" />}
        </span>
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink">{inv.email}</div>
          <div className="font-mono text-[11px] text-ink-faint">{expired ? `expirou ${relativeTime(inv.expiresAt)}` : `aguardando · expira ${relativeTime(inv.expiresAt)}`}</div>
        </div>
      </div>
      <RolePill access={inv} />
      <div className="flex items-center gap-2">
        {resending ? (
          <>
            <TtlPicker value={ttl} onChange={setTtl} />
            <button
              type="button"
              className="btn btn-ember h-8 px-3 text-xs"
              onClick={async () => {
                await api(`/api/sites/${siteId}/invitations/${inv.id}/resend`, { method: "POST", json: { ttl } });
                setResending(false);
                onChange();
              }}
            >
              Enviar
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost h-8 px-3 text-xs" onClick={() => setResending(true)}>
            <RotateCw className="size-3.5" /> Reenviar
          </button>
        )}
        <button
          type="button"
          aria-label={`Cancelar convite de ${inv.email}`}
          className="btn btn-ghost size-8 px-0"
          onClick={async () => {
            await api(`/api/sites/${siteId}/invitations/${inv.id}`, { method: "DELETE" });
            onChange();
          }}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </li>
  );
}

export default function SitePeoplePage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<SitePeople | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<SiteMember | null>(null);
  const [removing, setRemoving] = useState<SiteMember | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<SitePeople>(`/api/sites/${id}/members`));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? "Site não encontrado ou sem acesso." : "Não consegui carregar. A API e o banco estão rodando?");
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);
  // Deep link: /sites/:id?convidar=1 opens the invite sheet.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("convidar") === "1") setInviting(true);
  }, []);

  const canManage = data?.me.permissions.includes("members.invite") ?? false;
  const grantable = data?.me.isOrgOwner ? ALL_PERMISSIONS : (data?.me.permissions ?? []);

  return (
    <AppShell active="sites">
      <Link href="/sites" className="inline-flex w-fit items-center gap-1.5 px-1 font-mono text-[11px] text-ink-soft hover:text-ink">
        <ArrowLeft className="size-3.5" /> sites
      </Link>
      <PageHeader eyebrow={data?.site.url?.replace(/^https?:\/\//, "") ?? "site"} title={data?.site.name ?? "…"}>
        <Link href={`/relatorio?site=${id}`} className="btn btn-ghost">
          <FileBarChart className="size-4" /> Relatório do mês
        </Link>
        <Link href={`/quadro?site=${id}`} className="btn btn-ghost">
          <SquareKanban className="size-4" /> Quadro
        </Link>
        {canManage ? (
          <button type="button" className="btn btn-ember" onClick={() => setInviting(true)}>
            <UserPlus className="size-4" /> Convidar
          </button>
        ) : null}
      </PageHeader>
      <FormError message={error} />

      {data ? (
        <>
          <section className="glass p-4 sm:p-5" aria-labelledby="members-title">
            <div className="mb-2 flex items-baseline justify-between px-1">
              <h2 id="members-title" className="text-[15px] font-semibold text-ink">
                Com acesso <span className="ml-1 font-mono text-[11px] font-normal text-ink-faint">{data.members.length}</span>
              </h2>
            </div>
            <ul className="divide-y divide-line">
              {data.members.map((m) => {
                const isMe = m.userId === data.me.userId;
                return (
                  <li key={m.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={m.name} />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-ink">
                          {m.name} {isMe ? <span className="font-mono text-[10px] text-ink-faint">· você</span> : null}
                        </div>
                        <div className="truncate font-mono text-[11px] text-ink-faint">
                          {m.email} · desde {new Date(m.createdAt).toLocaleDateString("pt-BR")}
                        </div>
                      </div>
                    </div>
                    <RolePill access={m} />
                    {canManage && !isMe ? (
                      <div className="flex items-center gap-2">
                        <button type="button" className="btn btn-ghost h-8 px-3 text-xs" onClick={() => setEditing(m)}>
                          <Pencil className="size-3.5" /> Acesso
                        </button>
                        <button type="button" aria-label={`Remover ${m.name}`} className="btn btn-ghost size-8 px-0" onClick={() => setRemoving(m)}>
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          {canManage ? (
            <section className="glass p-4 sm:p-5" aria-labelledby="invites-title">
              <h2 id="invites-title" className="mb-2 px-1 text-[15px] font-semibold text-ink">
                Convites <span className="ml-1 font-mono text-[11px] font-normal text-ink-faint">{data.invites.length}</span>
              </h2>
              {data.invites.length ? (
                <ul className="divide-y divide-line">
                  {data.invites.map((inv) => (
                    <InviteRow key={inv.id} inv={inv} siteId={data.site.id} onChange={load} />
                  ))}
                </ul>
              ) : (
                <p className="px-1 py-3 text-[13px] text-ink-soft">Nenhum convite pendente.</p>
              )}
            </section>
          ) : null}

          {data.me.permissions.includes("incidents.view") ? <AlertRules siteId={data.site.id} /> : null}

          <InviteSheet open={inviting} onClose={() => setInviting(false)} siteId={data.site.id} siteName={data.site.name} grantable={grantable} onDone={load} />
          <EditAccessSheet member={editing} siteId={data.site.id} grantable={grantable} onClose={() => setEditing(null)} onDone={load} />
          <ConfirmRemove member={removing} siteId={data.site.id} onClose={() => setRemoving(null)} onDone={load} />
        </>
      ) : !error ? (
        <div className="glass h-64 animate-pulse" />
      ) : null}
    </AppShell>
  );
}
